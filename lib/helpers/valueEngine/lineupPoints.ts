// ============================================================
// Lineup points with availability (stage 21 of the 2026-11-30 Trade Finder
// rework plan). Pure.
// ============================================================
// A best lineup seated by expected points (chance to play × line) is blind
// to depth: a third quarterback in a Superflex league adds nothing until he
// out-projects a starter, though he plays every week one of the two is out.
// So a team's strength is read here, for the value engine and (since
// 2026-12-13) for Direction (direction/horizons.ts teamStrength).
//
// Here each player has a line (points when he plays) and a chance to play.
// The lineup is filled best line first, the way pickLineupSlots fills it, and
// a player takes a seat when he plays and a seat he can fill is still open.
// The expected points are exact for independent chances: the only thing the
// next player's seat depends on is how many better players at each position
// are playing, so the states are those four counts. Each slot list's states
// and moves are worked out once (a few hundred), and a lineup is then one
// pass over them per player: a trade generator reads thousands.
// ============================================================

import { pickLineupSlots } from "../lineup";

export interface Seat {
  /** QB / RB / WR / TE. */
  pos: string;
  /** Points when he plays. */
  line: number;
  /** The chance he plays (0–1). */
  p: number;
}

const POS_INDEX: Readonly<Record<string, number>> = { QB: 0, RB: 1, WR: 2, TE: 3 };
const POS_ORDER: readonly string[] = ["QB", "RB", "WR", "TE"];

interface SeatTable {
  /** States (the four counts) with the most players seated first: a move always goes to an earlier index. */
  size: number;
  /** move[state × 4 + position] = the state with one more player there, or −1 when he can't be seated. */
  move: Int32Array;
  /** The empty lineup. */
  start: number;
}

// Kept by the slot list itself (a league format: a handful in all), so every build of a league reads one table
// (Direction counts the bench with it since 2026-12-13: a build is dozens of lineups a team).
const tableCache = new Map<string, SeatTable>();

function seatTable(slots: readonly string[]): SeatTable {
  const cacheKey = slots.join(",");
  const hit = tableCache.get(cacheKey);
  if (hit) return hit;
  const fits = (counts: readonly number[]): boolean => {
    const list: string[] = [];
    counts.forEach((n, i) => { for (let k = 0; k < n; k++) list.push(POS_ORDER[i]); });
    return list.length <= slots.length && pickLineupSlots(slots, list, (x) => x).filter((o) => o >= 0).length === list.length;
  };
  // Every set of counts that can be seated, found outward from the empty lineup.
  const keyOf = (c: readonly number[]) => c.join(",");
  const found = new Map<string, number[]>([[keyOf([0, 0, 0, 0]), [0, 0, 0, 0]]]);
  const queue: number[][] = [[0, 0, 0, 0]];
  const edges = new Map<string, (string | null)[]>();
  while (queue.length) {
    const c = queue.shift()!;
    const out: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const next = c.slice(); next[i]++;
      const k = keyOf(next);
      if (found.has(k)) { out.push(k); continue; }
      if (fits(next)) { found.set(k, next); queue.push(next); out.push(k); } else out.push(null);
    }
    edges.set(keyOf(c), out);
  }
  const ordered = [...found.entries()].sort((a, b) => (b[1][0] + b[1][1] + b[1][2] + b[1][3]) - (a[1][0] + a[1][1] + a[1][2] + a[1][3]));
  const indexOf = new Map(ordered.map(([k], i) => [k, i]));
  const move = new Int32Array(ordered.length * 4).fill(-1);
  ordered.forEach(([k], s) => { edges.get(k)!.forEach((to, i) => { if (to != null) move[s * 4 + i] = indexOf.get(to)!; }); });
  const table: SeatTable = { size: ordered.length, move, start: indexOf.get(keyOf([0, 0, 0, 0]))! };
  tableCache.set(cacheKey, table);
  return table;
}

/**
 * The best lineup's expected points when each player plays with his own chance, independently of the others.
 * Positions other than QB / RB / WR / TE are skipped (the model has no line for them). Each slot list's seating
 * table is worked out once and kept.
 */
export function expectedLineup(slots: readonly string[], seats: readonly Seat[]): number {
  if (slots.length === 0) return 0;
  const cands = seats.filter((s) => s.line > 0 && s.p > 0 && POS_INDEX[s.pos] != null).sort((a, b) => b.line - a.line);
  if (cands.length === 0) return 0;
  const { size, move, start } = seatTable(slots);
  const mass = new Float64Array(size);
  mass[start] = 1;
  let total = 0;
  // States are ordered fullest first and a seat moves mass to an earlier index, so one forward pass per player
  // never moves the same mass twice.
  let first = start;
  for (const c of cands) {
    const pos = POS_INDEX[c.pos];
    const p = Math.min(1, c.p), q = 1 - p;
    let seatedAny = false;
    for (let s = first; s <= start; s++) {
      const m = mass[s];
      if (m === 0) continue;
      const to = move[s * 4 + pos];
      if (to < 0) continue;
      seatedAny = true;
      total += m * p * c.line;
      mass[to] += m * p;
      mass[s] = m * q;
      if (to < first) first = to;
    }
    // Nobody could be seated and the lineup is full in every state still holding mass: the rest can't add anything.
    if (!seatedAny) {
      let open = false;
      for (let s = first; s <= start && !open; s++) {
        if (mass[s] === 0) continue;
        for (let i = 0; i < 4; i++) if (move[s * 4 + i] >= 0) { open = true; break; }
      }
      if (!open) break;
    }
  }
  return total;
}

/** The plain version: everyone plays. The best lineup by line. */
export function fullLineup(slots: readonly string[], seats: readonly Seat[]): number {
  const cands = seats.filter((s) => s.line > 0 && POS_INDEX[s.pos] != null).sort((a, b) => b.line - a.line);
  let total = 0;
  for (const i of pickLineupSlots(slots, cands, (c) => c.pos)) if (i >= 0) total += cands[i].line;
  return total;
}
