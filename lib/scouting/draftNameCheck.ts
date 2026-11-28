// ============================================================
// After the draft: both sides of what didn't match (stage 4 of the
// 2026-11-27 positional value plan; the user's H-1 call)
// ============================================================
// The user, 11/27: after the NFL draft, list the drafted players not scouted
// and the scouted players not drafted side by side, to catch a name that just
// didn't match. So the Post-Draft tab's Surprise picks gain a second column
// and a list of likely pairs:
//   - Drafted / signed, not matched to the class: the surprise rows that
//     aren't "thin" (surprisePicks.ts: not on the board, on it in another
//     class, or a name two prospects share).
//   - On the board, holding no pick: the class's QB / RB / WR / TE no stored
//     pick went to (nflDraft.ts claimDraftPicks: by name, or a pick set by
//     hand), in OVR order. Each says whether he's marked undrafted and which
//     undrafted signing his name matches.
//   - Likely the same player: a drafted / signed name and an unmatched board
//     name that look like one person (pairWhy below). "Same player" saves the
//     pick onto the board prospect, which then holds it by hand.
// An undrafted signing paired by hand has nowhere to keep the link, so a
// board prospect marked undrafted at that signing's team, paired with it,
// counts as signed there and the pair goes away.
// Pure.
// ============================================================

import { normalizeRookieName } from "../helpers/formatting";
import { UNDRAFTED_ROUND } from "../draftRound";
import { claimDraftPicks, nflTeamId, type DraftPickRow } from "../nflDraft";
import { schoolKey } from "./fortyFill";
import { udfasOf, type SurpriseRow, type UdfaRow } from "./surprisePicks";

const SKILL: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE"]);

export interface NameCheckProspect {
  id: string;
  name: string;
  position: string;
  school: string | null;
  draft_class_year: number | null;
  overall_rank: number | null;
  draft_round: number | null;
  draft_pick: number | null;
  draft_team: string | null;
}

export interface BoardLeftover {
  id: string;
  name: string;
  position: string;
  school: string | null;
  overall_rank: number | null;
  /** His saved round: UNDRAFTED_ROUND = marked undrafted; 1–7 = set, but no stored pick is at it. */
  draft_round: number | null;
  draft_team: string | null;
  /** The undrafted signing he matches (by name, or paired by hand); null when none does. */
  signed: { team: string | null; released: boolean; byHand: boolean } | null;
}

export type PairWhy =
  /** The same name: two on the board share it, so the pick couldn't go to either. */
  | "same_name"
  /** A letter or two apart (Kamari / Kamarie), at his position or his school. */
  | "spelling"
  /** Same last name and position; the first name differs (Boobie / Ethan, Cam / Cameron). */
  | "nickname"
  /** Same first name, position and school; the last name differs. */
  | "last_name";

export interface LikelyPair {
  key: string;
  /** The drafted or signed side. */
  draft: SurpriseRow;
  board: BoardLeftover;
  why: PairWhy;
}

export interface DraftNameCheck {
  /** The class's draft is finished (round 7 is in), so holding no pick means not drafted. */
  complete: boolean;
  /** Drafted or signed, not matched to the class: pick order, then the signings. */
  unmatched: SurpriseRow[];
  /** The class's QB / RB / WR / TE holding no pick: by OVR, then the unranked by name. */
  board: BoardLeftover[];
  /** Drafted picks first (pick order), then signings; each pair's strongest reason. */
  pairs: LikelyPair[];
}

const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b\.?/g;
/** "Ellis Robinson-Hall IV" → ["ellis", "robinson", "hall"]. */
function nameWords(name: string): string[] {
  return name.toLowerCase().replace(SUFFIX, " ").replace(/-/g, " ").replace(/[^a-z\s]/g, "").trim().split(/\s+/).filter(Boolean);
}

/** Edit distance (insert, delete, swap a letter), stopping early past `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** One first name is the other's start, or they share three letters (Cam / Cameron, Nick / Nicholas). */
function firstNamesRelated(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  return a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3);
}

/** A name read once for pairing: the whole name squashed, first and last words, position, school key. */
export interface NameKey { norm: string; first: string | null; last: string | null; position: string; school: string | null }

export function nameKey(name: string, position: string, school: string | null): NameKey {
  const w = nameWords(name);
  return {
    norm: normalizeRookieName(name),
    first: w.length >= 2 ? w[0] : null,
    last: w.length >= 2 ? w[w.length - 1] : null,
    position,
    school: school ? schoolKey(school) || null : null,
  };
}

/** pairWhy on names already read (nameKey): for matching one list against another many times over. */
export function pairWhyKeys(d: NameKey, b: NameKey): PairWhy | null {
  if (!d.norm || !b.norm) return null;
  if (d.norm === b.norm) return "same_name";
  const samePos = d.position === b.position;
  const sameSchool = d.school != null && d.school === b.school;
  const shorter = Math.min(d.norm.length, b.norm.length);
  const allowed = shorter >= 10 ? 2 : 1;
  // Short names sit too close together to call (Ty Lee / Ty Leo): 7 letters at least, 2 apart from 10.
  if (shorter >= 7 && (samePos || sameSchool) && editDistance(d.norm, b.norm, allowed) <= allowed) return "spelling";
  if (!d.first || !d.last || !b.first || !b.last || !samePos) return null;
  if (d.last === b.last && (sameSchool || firstNamesRelated(d.first, b.first))) return "nickname";
  if (sameSchool && d.first === b.first) return "last_name";
  return null;
}

/**
 * Why a drafted / signed name and a board name look like one person, or null.
 * `college` is the draft's (null for a signing: the contracts data has none).
 */
export function pairWhy(
  draft: { name: string; position: string; college: string | null },
  board: { name: string; position: string; school: string | null },
): PairWhy | null {
  return pairWhyKeys(nameKey(draft.name, draft.position, draft.college), nameKey(board.name, board.position, board.school));
}

const WHY_ORDER: Record<PairWhy, number> = { same_name: 0, spelling: 1, nickname: 2, last_name: 3 };

/** "Same name: two on your board share it" / "Spelled a letter or two apart" / … */
export function pairWhyText(why: PairWhy): string {
  switch (why) {
    case "same_name": return "Same name: two on your board share it";
    case "spelling": return "Spelled a letter or two apart";
    case "nickname": return "Same last name and position, another first name";
    case "last_name": return "Same first name, position and school, another last name";
  }
}

/**
 * Both sides of the class's draft that didn't match, and the likely pairs.
 * `surprises` is surprisePicks(...).rows for the same inputs.
 */
export function draftNameCheck(
  year: number,
  picks: readonly DraftPickRow[],
  udfaRows: readonly UdfaRow[],
  prospects: readonly NameCheckProspect[],
  surprises: readonly SurpriseRow[],
): DraftNameCheck {
  const yearPicks = picks.filter((pk) => pk.year === year);
  const complete = yearPicks.some((pk) => pk.round >= 7);
  const pool = prospects.filter((p) => p.draft_class_year === year && SKILL.has(p.position));
  const { claims } = claimDraftPicks(pool, yearPicks);

  // Undrafted signings by name, for the board side: one board prospect of that name, position settling two signings.
  const poolNames = new Map<string, number>();
  for (const p of pool) poolNames.set(normalizeRookieName(p.name), (poolNames.get(normalizeRookieName(p.name)) ?? 0) + 1);
  const draftedNames = new Set(yearPicks.map((pk) => normalizeRookieName(pk.name)));
  const udfas = udfasOf(udfaRows, year).filter((r) => !draftedNames.has(normalizeRookieName(r.player)));
  const udfaByName = new Map<string, UdfaRow[]>();
  for (const r of udfas) {
    const k = normalizeRookieName(r.player);
    udfaByName.set(k, [...(udfaByName.get(k) ?? []), r]);
  }
  const signingOf = (p: NameCheckProspect): UdfaRow | null => {
    const k = normalizeRookieName(p.name);
    if (poolNames.get(k) !== 1) return null;
    let rows = udfaByName.get(k) ?? [];
    if (rows.length > 1) rows = rows.filter((r) => udfaPos(r.position) === p.position);
    return rows.length === 1 ? rows[0] : null;
  };

  const board: BoardLeftover[] = pool.filter((p) => !claims.has(p.id)).map((p) => {
    const s = signingOf(p);
    return {
      id: p.id, name: p.name, position: p.position, school: p.school, overall_rank: p.overall_rank,
      draft_round: p.draft_round, draft_team: p.draft_team,
      signed: s ? { team: s.team, released: !s.is_active, byHand: false } : null,
    };
  }).sort((a, b) => (a.overall_rank ?? Infinity) - (b.overall_rank ?? Infinity) || a.name.localeCompare(b.name));

  // The drafted / signed side: every surprise row but the thin ones.
  let unmatched = surprises.filter((r) => r.why !== "thin");
  const rowKey = new Map(unmatched.map((r) => [r.key, nameKey(r.name, r.position, r.college)]));
  const boardKey = new Map(board.map((b) => [b.id, nameKey(b.name, b.position, b.school)]));

  // A signing paired by hand: a board prospect marked undrafted at its team, whose name pairs with it.
  const handSigned = new Set<string>(); // surprise row keys
  for (const r of unmatched) {
    if (r.pick || r.why !== "off_board") continue;
    const team = nflTeamId(r.team);
    if (team == null) continue;
    const holders = board.filter((b) => !b.signed && b.draft_round === UNDRAFTED_ROUND && nflTeamId(b.draft_team) === team
      && pairWhyKeys(rowKey.get(r.key)!, boardKey.get(b.id)!) != null);
    if (holders.length !== 1) continue;
    holders[0].signed = { team: r.team, released: r.released, byHand: true };
    handSigned.add(r.key);
  }
  unmatched = unmatched.filter((r) => !handSigned.has(r.key));

  const pairs: LikelyPair[] = [];
  for (const r of unmatched) {
    if (r.why === "other_class") continue; // on the board in another class: move him, then the pick matches by name
    for (const b of board) {
      if (b.signed) continue; // his own signing already speaks for him
      const why = pairWhyKeys(rowKey.get(r.key)!, boardKey.get(b.id)!);
      if (why) pairs.push({ key: `${r.key}|${b.id}`, draft: r, board: b, why });
    }
  }
  const rowOrder = new Map(unmatched.map((r, i) => [r.key, i]));
  pairs.sort((a, b) => rowOrder.get(a.draft.key)! - rowOrder.get(b.draft.key)! || WHY_ORDER[a.why] - WHY_ORDER[b.why]
    || (a.board.overall_rank ?? Infinity) - (b.board.overall_rank ?? Infinity));

  return { complete, unmatched, board, pairs };
}

/** OverTheCap's position as a board position (FB / HB → RB). */
function udfaPos(pos: string): string {
  const p = pos.trim().toUpperCase();
  return p === "FB" || p === "HB" ? "RB" : p;
}

/** Board prospects in a pair with a drafted pick the user hasn't set aside ("Not him", by pair key). */
export function pairedWithPick(check: DraftNameCheck, dismissed: ReadonlySet<string> = new Set()): Set<string> {
  return new Set(check.pairs.filter((p) => p.draft.pick && !dismissed.has(p.key)).map((p) => p.board.id));
}

/**
 * The board prospects "Mark the rest undrafted" writes, with the team of the
 * signing each matches: no round set yet, and not in a pair with a drafted
 * pick (the user settles those first). Only once the draft is finished.
 */
export function restUndrafted(check: DraftNameCheck, dismissed: ReadonlySet<string> = new Set()): { id: string; draft_team: string | null }[] {
  if (!check.complete) return [];
  const paired = pairedWithPick(check, dismissed);
  return check.board
    .filter((b) => b.draft_round == null && !paired.has(b.id))
    .map((b) => ({ id: b.id, draft_team: b.signed?.team ?? b.draft_team }));
}
