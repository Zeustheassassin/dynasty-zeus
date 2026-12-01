// ============================================================
// The Draft Hub's rookie board, built from the user's Scouting prospects.
// ============================================================
// Draft board sync, Stage 3 (the user's rules, 2026-10-09):
//   - The order is the Scouting Big Board's OVR (prospects.overall_rank) for
//     the class, and nothing else: no dragging or typed ranks here.
//   - Ranked prospects first; unranked always below, by Dynasty Score, then name.
//   - Dynasty, Dynasty+ and the sample dot are the scores saved on the last Big
//     Board visit (prospects.board_scores, lib/scouting/boardScores.ts). The
//     board never computes them.
//   - FC value is FantasyCalc's: by his Sleeper id once he's linked (the
//     Sleeper link, migration 110), else by name, and then only against
//     FantasyCalc's rookies of the board's class (fcClassValues), so a
//     prospect never takes a same-named veteran's value.
// ============================================================

import { normalizeRookieName } from "./formatting";
import { nflDraftSlotLabel } from "../draftRound";
import type { BoardScores, Prospect, RookieBoardPlayer } from "../types";

export const DRAFT_BOARD_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

/** The prospect columns the board reads (the consensus rank prices a rookie FantasyCalc hasn't valued in the mock rookie draft: simRookies.ts). */
export const DRAFT_BOARD_COLUMNS =
  "id,name,position,school,draft_class_year,overall_rank,draft_round,draft_pick,draft_team,board_scores,sleeper_id,consensus_rank,consensus_class,weight";

export type DraftBoardProspect =
  Pick<Prospect, "id" | "name" | "position" | "school" | "draft_class_year" | "overall_rank" | "draft_round" | "draft_pick" | "draft_team" | "consensus_rank" | "consensus_class">
  & {
    board_scores?: BoardScores | null;
    /** His Sleeper player (the Sleeper link, migration 110); null until linked. */
    sleeper_id?: string | null;
    /** His weight in pounds (measured once weighed in, else listed): the rookie model reads a tight end's (stage 16). */
    weight?: number | null;
  };

const byName = (a: DraftBoardProspect, b: DraftBoardProspect) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The board's order: OVR first (ties by name), then the unranked by Dynasty Score (none last), then name. */
export function sortDraftBoard<T extends DraftBoardProspect>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const ra = a.overall_rank, rb = b.overall_rank;
    if (ra != null && rb != null) return ra - rb || byName(a, b);
    if (ra != null) return -1;
    if (rb != null) return 1;
    const da = a.board_scores?.dynasty ?? null, db = b.board_scores?.dynasty ?? null;
    if (da != null && db != null && da !== db) return db - da;
    if (da != null && db == null) return -1;
    if (db != null && da == null) return 1;
    return byName(a, b);
  });
}

/** "NYJ · R1 · #3" once he's drafted (an NFL team is set), else null. */
export function nflDraftLabel(p: Pick<DraftBoardProspect, "draft_team" | "draft_round" | "draft_pick">): string | null {
  if (!p.draft_team) return null;
  return nflDraftSlotLabel({ team: p.draft_team, round: p.draft_round, pick: p.draft_pick });
}

/** The newest saved_at among the rows' saved scores, or null. */
export function latestScoresSavedAt(rows: readonly DraftBoardProspect[]): string | null {
  let latest: string | null = null;
  for (const p of rows) {
    const at = p.board_scores?.saved_at;
    if (at && (latest == null || at > latest)) latest = at;
  }
  return latest;
}

// ── FantasyCalc ─────────────────────────────────────────────

export interface FcClassEntry {
  value: number;
  position: string;
}

interface FcRawEntry {
  value?: unknown;
  player?: {
    name?: string;
    firstName?: string;
    lastName?: string;
    position?: string;
    sleeperId?: unknown;
    maybeYoe?: number | null;
    maybeTeam?: string | null;
    maybeDraftInfo?: { year?: number | null } | null;
  };
}

/** One of FantasyCalc's players who can be in class `classYear` (fcClassValues). */
export interface FcClassRookie extends FcClassEntry {
  name: string;
  /** His Sleeper id when FantasyCalc has one. */
  sleeperId: string | null;
}

/**
 * FantasyCalc's players who can be in class `classYear`, in FantasyCalc's
 * order (by value): drafted that year, or not drafted yet (no draft info, no
 * NFL experience and no team). That leaves out veterans, whose names
 * prospects share (T.J. Moore would otherwise take DJ Moore's value), and last
 * class's undrafted rookies once they've signed. The cost: this class's
 * undrafted rookies drop out once they sign, until the Sleeper link.
 */
export function fcClassRookies(fcRaw: readonly unknown[], classYear: number): FcClassRookie[] {
  const out: FcClassRookie[] = [];
  for (const raw of fcRaw) {
    const { value, player } = (raw ?? {}) as FcRawEntry;
    if (!player || player.position === "PICK" || typeof value !== "number" || value <= 0) continue;
    const draftYear = player.maybeDraftInfo?.year;
    const team = (player.maybeTeam ?? "").trim().toUpperCase();
    const eligible = typeof draftYear === "number"
      ? draftYear === classYear
      : !player.maybeYoe && (team === "" || team === "FA");
    if (!eligible) continue;
    const name = player.name || `${player.firstName ?? ""} ${player.lastName ?? ""}`.trim();
    const id = player.sleeperId;
    out.push({
      name, value, position: player.position ?? "",
      sleeperId: typeof id === "string" || typeof id === "number" ? String(id) : null,
    });
  }
  return out;
}

/** fcClassRookies by normalized name. FantasyCalc lists by value, so a repeated name keeps the higher one. */
export function fcClassValues(fcRaw: readonly unknown[], classYear: number): Map<string, FcClassEntry> {
  const out = new Map<string, FcClassEntry>();
  for (const r of fcClassRookies(fcRaw, classYear)) {
    const key = normalizeRookieName(r.name);
    if (key && !out.has(key)) out.set(key, { value: r.value, position: r.position });
  }
  return out;
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[m][n];
}

/** FantasyCalc's value by Sleeper id, for every player it lists (a linked prospect is certain, so no class filter). */
export function fcSleeperValues(fcRaw: readonly unknown[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of fcRaw) {
    const { value, player } = (raw ?? {}) as FcRawEntry & { player?: { sleeperId?: unknown } };
    const id = player?.sleeperId;
    if (!player || player.position === "PICK" || typeof value !== "number" || value <= 0 || (typeof id !== "string" && typeof id !== "number")) continue;
    if (!out.has(String(id))) out.set(String(id), value);
  }
  return out;
}

/**
 * A board prospect's FC value: by his Sleeper id once he's linked (that also
 * covers the class's undrafted rookies after they sign, whom fcClassValues
 * drops), else by name (fcValueFor).
 */
export function boardFcValue(
  p: Pick<DraftBoardProspect, "name" | "position" | "sleeper_id">,
  fc: ReadonlyMap<string, FcClassEntry>,
  fcById: ReadonlyMap<string, number>,
): number {
  return (p.sleeper_id ? fcById.get(p.sleeper_id) : undefined) ?? fcValueFor(p.name, p.position, fc);
}

/**
 * A prospect's FC value from fcClassValues, or 0. An exact name counts at any
 * position; a near miss (1 letter off, 2 for long names) only at his own.
 */
export function fcValueFor(name: string, position: string, fc: ReadonlyMap<string, FcClassEntry>): number {
  const norm = normalizeRookieName(name);
  if (!norm) return 0;
  const exact = fc.get(norm);
  if (exact) return exact.value;
  const maxDist = norm.length <= 12 ? 1 : 2;
  let best = 0, bestDist = Infinity;
  for (const [key, e] of fc) {
    if (e.position !== position || Math.abs(key.length - norm.length) > maxDist) continue;
    const d = levenshtein(norm, key);
    if (d <= maxDist && d < bestDist) { bestDist = d; best = e.value; }
  }
  return best;
}

// ── Tiers (the user's call, 2026-11-17; they replace the tiers picked by hand) ──
// Tiers fill themselves from the saved score in 0.25-wide brackets on whole
// quarters (+2.00 to +2.25, +1.75 to +2.00, ...). T1 is the bracket holding
// the class's top score, and every bracket below it is the next tier number
// even when nobody is in it, so an empty bracket skips its number. A bracket
// holds its lower edge (+2.00 is in +2.00 to +2.25), and a score is read at
// the board's two decimals, so the tier always matches the number on the row.
// The score is Dynasty until the class's NFL draft is over (draftClass.ts
// nflDraftOver: draft Saturday, 6:00 pm Central, the user's call 2026-11-27;
// it was May 1 before) and Dynasty+ from then, the same switch as a league's
// order; a prospect without that score has no tier.

export const TIER_STEP = 0.25;

export interface DraftBoardTier {
  tier: number;
  /** The bracket: low edge included, high edge not. */
  low: number;
  high: number;
}

/** The saved score the tiers (and a league's order) read: Dynasty+ once the class's NFL draft is over (`drafted`), else Dynasty. */
export function tierScore(p: Pick<DraftBoardProspect, "board_scores">, drafted: boolean): number | null {
  const v = drafted ? p.board_scores?.plus : p.board_scores?.dynasty;
  return v != null && Number.isFinite(v) ? v : null;
}

/** The quarter a score sits in, counted from 0: +2.00 to +2.25 is 8, −0.25 to 0 is −1. */
const bracketOf = (v: number) => Math.floor(Math.round(Number(v.toFixed(2)) * 100) / (TIER_STEP * 100));

/** Each scored prospect's tier, across the whole class (a position filter doesn't renumber them). */
export function draftBoardTiers(rows: readonly DraftBoardProspect[], drafted: boolean): Map<string, DraftBoardTier> {
  const brackets = new Map<string, number>();
  for (const p of rows) {
    const v = tierScore(p, drafted);
    if (v != null) brackets.set(p.id, bracketOf(v));
  }
  const out = new Map<string, DraftBoardTier>();
  if (brackets.size === 0) return out;
  const top = Math.max(...brackets.values());
  for (const [id, b] of brackets) out.set(id, { tier: top - b + 1, low: b * TIER_STEP, high: (b + 1) * TIER_STEP });
  return out;
}

/** "+1.75 to +2.00". */
export function tierRangeLabel(t: Pick<DraftBoardTier, "low" | "high">): string {
  const s = (v: number) => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(2)}`;
  return `${s(t.low)} to ${s(t.high)}`;
}

// ── Snapshots ───────────────────────────────────────────────

/** One row of a saved board (big_board_snapshots.snapshot_data). */
export interface DraftBoardSnapshotRow {
  prospect_id: string;
  /** His Sleeper id once linked (migration 110); null before (and on older snapshots). */
  player_id: string | null;
  name: string;
  position: string;
  school: string | null;
  /** NFL team, once drafted. */
  team: string | null;
  /** Place on the board, 1..N. */
  rank: number;
  ovr: number | null;
  tier: number | null;
  fc_value: number;
  dynasty: number | null;
  plus: number | null;
  /** Dynasty+ was projected from his consensus big board rank (no round set yet); absent on older snapshots. */
  plus_projected?: boolean;
  /** With plus_projected: projected undrafted, off the consensus board (NC); absent on older snapshots. */
  plus_nc?: boolean;
  nfl_draft: { team: string; round: number | null; pick: number | null } | null;
}

/** The board as a snapshot, in board order. */
export function draftBoardSnapshotRows(
  board: readonly DraftBoardProspect[],
  tiers: ReadonlyMap<string, Pick<DraftBoardTier, "tier">>,
  fcFor: (p: DraftBoardProspect) => number,
): DraftBoardSnapshotRow[] {
  return board.map((p, i) => ({
    prospect_id: p.id,
    player_id: p.sleeper_id ?? null,
    name: p.name,
    position: p.position,
    school: p.school || null,
    team: p.draft_team || null,
    rank: i + 1,
    ovr: p.overall_rank,
    tier: tiers.get(p.id)?.tier ?? null,
    fc_value: fcFor(p),
    dynasty: p.board_scores?.dynasty ?? null,
    plus: p.board_scores?.plus ?? null,
    ...(p.board_scores?.plus != null && p.board_scores.plus_projected ? { plus_projected: true } : {}),
    ...(p.board_scores?.plus != null && p.board_scores.plus_projected && p.board_scores.plus_nc ? { plus_nc: true } : {}),
    nfl_draft: p.draft_team || p.draft_round != null || p.draft_pick != null
      ? { team: p.draft_team ?? "", round: p.draft_round, pick: p.draft_pick }
      : null,
  }));
}

// ── The live draft (Stage 4) ────────────────────────────────

/**
 * The board as the live draft's rookie list, in board order. A linked
 * prospect (the Sleeper link, migration 110) is his Sleeper id, and takes the
 * market pool's NFL team, ADP and FC value by that id (FC by id from
 * `fcById` when the pool doesn't list him). One not linked takes the pool's
 * by normalized name, as before the link; without a match he keeps no id,
 * his drafted NFL team and no ADP.
 */
export function draftBoardRookies(
  board: readonly DraftBoardProspect[],
  pool: readonly RookieBoardPlayer[],
  fcById?: (sleeperId: string) => number | undefined,
): RookieBoardPlayer[] {
  const poolByName = new Map<string, RookieBoardPlayer>();
  const poolById = new Map<string, RookieBoardPlayer>();
  for (const r of pool) {
    const key = normalizeRookieName(r.name);
    if (key && !poolByName.has(key)) poolByName.set(key, r);
    if (r.player_id && !poolById.has(String(r.player_id))) poolById.set(String(r.player_id), r);
  }
  return board.map((p, i) => {
    const id = p.sleeper_id ?? null;
    const m = id ? poolById.get(id) : poolByName.get(normalizeRookieName(p.name));
    return {
      player_id: id ?? m?.player_id ?? null,
      name: p.name,
      position: p.position,
      team: m?.team || p.draft_team || "",
      adp: m?.adp ?? Number.MAX_SAFE_INTEGER,
      fcValue: m?.fcValue || (id ? fcById?.(id) ?? 0 : 0),
      boardRank: i + 1,
    };
  });
}

/** The same rookie by Sleeper id or normalized name. */
export function sameRookie(a: Pick<RookieBoardPlayer, "player_id" | "name">, b: Pick<RookieBoardPlayer, "player_id" | "name">): boolean {
  if (a.player_id && b.player_id && a.player_id === b.player_id) return true;
  return !!a.name && normalizeRookieName(a.name) === normalizeRookieName(b.name);
}

/**
 * `first`, then the rookies of `rest` not in it (by Sleeper id or name). The
 * board then the pool is the user's own pick list; the pool then the board is
 * the market pool, so a prospect Sleeper doesn't list yet still counts.
 */
export function unionRookies(
  first: readonly RookieBoardPlayer[],
  rest: readonly RookieBoardPlayer[],
): RookieBoardPlayer[] {
  const ids = new Set(first.map((r) => r.player_id).filter(Boolean));
  const names = new Set(first.map((r) => normalizeRookieName(r.name)));
  return [
    ...first,
    ...rest.filter((r) => !(r.player_id && ids.has(r.player_id)) && !names.has(normalizeRookieName(r.name))),
  ];
}

/** A board prospect taken in this draft: by his linked Sleeper id, or by `name:` (draftedPlayerIds carries both). */
export function boardProspectTaken(p: Pick<DraftBoardProspect, "name" | "sleeper_id">, drafted: ReadonlySet<string>): boolean {
  return isDraftedRookie({ player_id: p.sleeper_id ?? null, name: p.name }, drafted);
}

/** Taken in this draft: by Sleeper id, or by `name:` (draftedPlayerIds carries both). */
export function isDraftedRookie(r: Pick<RookieBoardPlayer, "player_id" | "name">, drafted: ReadonlySet<string>): boolean {
  if (r.player_id && drafted.has(String(r.player_id))) return true;
  return !!r.name && drafted.has(`name:${normalizeRookieName(r.name)}`);
}

// ── Notes (rookie_board_tiers.notes, keyed by prospect id) ──
// The row's `tiers` column holds the tiers once picked by hand. Nothing reads
// or writes it since the tiers fill themselves (2026-11-17); it's left as it was.

/** A stored notes map, keeping only non-empty text. */
export function readNotes(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v.trim()) out[k] = v;
  return out;
}
