// ============================================================
// The live startup board (startup draft plan S6, 2026-12-10). Pure.
// ============================================================
// The plan's S6: "a board for 25-30 rounds, his roster by lineup slot, best
// available by blend, the three while on the clock, one row for the next
// kicker". Best available, the three and the kicker row are the Startup
// Board's (startupBoard.ts); this file adds:
//
//   the grid       every pick of the startup by round and board column, who
//                  made it or holds it (the draft's own traded picks:
//                  draftPickOrder), the kicker a pick took and the rookie pick
//                  he stands for, the user's picks and the pick on the clock.
//   his lineup     the players the user's rosters took, put in the league's
//                  starting slots best blend first (each fixed slot, then the
//                  flex slots narrowest first), the rest on the bench. A kicker
//                  that stands for a rookie pick is a pick, not a player.
//   the kicker     where rooms usually take kicker N: in the user's own past
//   room           kicker startups (Sleeper's kicker ADP is of leagues that
//                  start a kicker: its first at 281, where his rooms took the
//                  first at 14, 19 and 28). Kicker N of this startup is matched
//                  to the same share of a round in each past one (all of his
//                  are 12 teams, so N to N), and its pick there to the same
//                  share of a round here; the middle of them is the room's.
// ============================================================

import type { SleeperDraftPick } from "../types";
import { slotLabel, type DraftSlotPick } from "./myDrafts";
import type { KickerPick } from "./startupClass";

// ── The grid ─────────────────────────────────────────────────

export interface StartupGridCell {
  pickNo: number;
  round: number;
  /** "2.05": round and place in the round (the order picks are made, whatever the snake). */
  slot: string;
  /** The board column making it. */
  draftSlot: number;
  /** Who made it (a pick made) or holds it now (one still to make); null when the order doesn't say. */
  holder: number | null;
  /** The column's own roster: `holder` differs when the pick was traded. */
  original: number | null;
  traded: boolean;
  /** The player taken (null: not made yet). */
  made: { playerId: string; name: string; pos: string; team: string | null } | null;
  /** A kicker taken here who stands for a rookie pick: which kicker, and the pick (null past the rookie draft). */
  kicker: { n: number; slot: string | null } | null;
  mine: boolean;
  /** The pick on the clock. */
  current: boolean;
}

type GridPick = Pick<SleeperDraftPick, "pick_no" | "player_id" | "roster_id" | "metadata">;

/**
 * The startup's picks as a board: one row a round, one cell a board column (column 1 first), so in a snake the picks
 * of an even round run right to left as they do in Sleeper's room.
 */
export function startupGrid(input: {
  order: readonly DraftSlotPick[];
  picks: readonly GridPick[];
  myRosterIds: ReadonlySet<number>;
  /** The kickers that stand for rookie picks (StartupRead.kickers; empty unless the startup takes kickers). */
  kickers?: readonly Pick<KickerPick, "n" | "slot" | "startupPickNo">[];
  /** The pick on the clock (null: none). */
  currentPickNo?: number | null;
}): StartupGridCell[][] {
  const made = new Map<number, GridPick>();
  for (const p of input.picks) if (p.player_id) made.set(Number(p.pick_no), p);
  const kickerAt = new Map((input.kickers ?? []).map((k) => [k.startupPickNo, k]));
  const rounds = new Map<number, StartupGridCell[]>();
  for (const o of input.order) {
    const p = made.get(o.pickNo);
    const holder = p ? (Number(p.roster_id) || o.ownerRosterId) : o.ownerRosterId;
    const k = kickerAt.get(o.pickNo);
    const name = p ? [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || String(p.player_id) : "";
    const cell: StartupGridCell = {
      pickNo: o.pickNo, round: o.round, slot: o.slot, draftSlot: o.draftSlot,
      holder, original: o.originalRosterId,
      traded: holder != null && o.originalRosterId != null && holder !== o.originalRosterId,
      made: p ? { playerId: String(p.player_id), name, pos: String(p.metadata?.position ?? ""), team: p.metadata?.team || null } : null,
      kicker: p && k ? { n: k.n, slot: k.slot } : null,
      mine: holder != null && input.myRosterIds.has(holder),
      current: !p && input.currentPickNo === o.pickNo,
    };
    const row = rounds.get(o.round) ?? [];
    row.push(cell);
    rounds.set(o.round, row);
  }
  return [...rounds.keys()].sort((a, b) => a - b).map((r) => rounds.get(r)!.sort((a, b) => a.draftSlot - b.draftSlot));
}

// ── His lineup ───────────────────────────────────────────────

/** Who may fill a starting slot. Slots not here (BN, IR, TAXI) start nobody. */
export const SLOT_ELIGIBLE: Readonly<Record<string, readonly string[]>> = {
  QB: ["QB"], RB: ["RB"], WR: ["WR"], TE: ["TE"], K: ["K"], DEF: ["DEF"],
  REC_FLEX: ["WR", "TE"], WRRB_FLEX: ["RB", "WR"], FLEX: ["RB", "WR", "TE"], SUPER_FLEX: ["QB", "RB", "WR", "TE"],
  DL: ["DL"], LB: ["LB"], DB: ["DB"], IDP_FLEX: ["DL", "LB", "DB"],
};

export const SLOT_LABEL: Readonly<Record<string, string>> = {
  SUPER_FLEX: "SF", REC_FLEX: "W/T", WRRB_FLEX: "W/R", FLEX: "FLEX", IDP_FLEX: "IDP",
};

export interface LineupPlayer {
  key: string;
  playerId: string | null;
  name: string;
  pos: string;
  /** What he is worth on the board (his blend; 0 when the board doesn't list him). */
  value: number;
}

export interface LineupSlot {
  /** The league's slot, "SUPER_FLEX". */
  slot: string;
  label: string;
  player: LineupPlayer | null;
}

export interface StartupLineup {
  starters: LineupSlot[];
  bench: LineupPlayer[];
  /** Starting slots still open. */
  open: number;
}

/**
 * The user's players in the league's starting slots: each slot that takes one position first, then the flex slots
 * from the narrowest (fewest positions) to the widest, each with the best value left that may play it. The rest sit
 * on the bench, best first.
 */
export function startupLineup(rosterPositions: readonly string[] | null | undefined, players: readonly LineupPlayer[]): StartupLineup {
  const starters: LineupSlot[] = (rosterPositions ?? [])
    .filter((s) => SLOT_ELIGIBLE[s])
    .map((slot) => ({ slot, label: SLOT_LABEL[slot] ?? slot, player: null }));
  const left = [...players].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const fillOrder = starters
    .map((s, i) => ({ s, i, width: SLOT_ELIGIBLE[s.slot].length }))
    .sort((a, b) => a.width - b.width || a.i - b.i);
  for (const { s } of fillOrder) {
    const at = left.findIndex((p) => SLOT_ELIGIBLE[s.slot].includes(p.pos));
    if (at >= 0) s.player = left.splice(at, 1)[0];
  }
  return { starters, bench: left, open: starters.filter((s) => !s.player).length };
}

// ── Where rooms take kicker N ────────────────────────────────

/** One of the user's past kicker startups, as kept: its teams and the pick number of each kicker taken, in order. */
export interface PastKickerStartup {
  teams: number;
  kickerPickNos: number[];
  /** The startup's season: the class its kickers stood for (absent in the offline fit's list). */
  season?: number;
}

/**
 * Classes whose kicker startups are left out of the kicker room. The user, 12/13/2026: "generally 4.12 is gone before
 * end of round 22 -23 last year was outlier as it was a weak draft class". Measured the same day on his 12-team
 * Superflex kicker startups: the last pick of a four-round rookie draft (kicker 48) went in rounds 19.3 to 24.3 in
 * 2024 (six startups, middle 21.2) and 20.6 and 23.4 in 2025; in 2026 it went in rounds 24.9 and 26.3, and the first
 * kicker at picks 17 to 20 against 7 to 13 in 2024. With 2026 in, the middle of kicker 48 is pick 268 (round 22.3);
 * without it 254 (round 21.2).
 */
export const KICKER_ROOM_WEAK_CLASSES: readonly number[] = [2026];
/** With fewer other startups than this, the weak classes are read after all. */
export const KICKER_ROOM_MIN_STARTUPS = 3;

/** The past kicker startups the kicker room stands on: the weak classes left out while enough others remain. */
export function kickerRoomHistory<T extends Pick<PastKickerStartup, "season">>(history: readonly T[]): T[] {
  const kept = history.filter((h) => h.season == null || !KICKER_ROOM_WEAK_CLASSES.includes(h.season));
  return kept.length >= KICKER_ROOM_MIN_STARTUPS ? kept : [...history];
}

/** A startup is one of kicker picks when it took at least this many rounds' worth of kickers: a league that starts a
 *  kicker takes one or two a team, a kicker startup teams x its rookie rounds (36 or 48 on the account). */
export const KICKER_STARTUP_MIN_ROUNDS = 2;

/** The pick numbers of a startup's kickers, in order; empty when it isn't a kicker startup. */
export function pastKickerPickNos(picks: readonly Pick<SleeperDraftPick, "pick_no" | "player_id" | "metadata">[], teams: number): number[] {
  const ks = picks
    .filter((p) => p.player_id && p.metadata?.position === "K")
    .map((p) => Number(p.pick_no))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  return teams > 0 && ks.length >= KICKER_STARTUP_MIN_ROUNDS * teams ? ks : [];
}

export interface KickerRoom {
  /** The startup pick where rooms usually take him (the middle of the past startups). */
  pickNo: number;
  /** That pick as "round.place" in this startup. */
  slot: string;
  /** The earliest and latest of the past startups, as picks here. */
  from: number;
  to: number;
  /** Past startups it stands on. */
  drafts: number;
}

const medianOf = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Where rooms usually take kicker `n` of a startup of `teams` teams, from the user's past kicker startups. */
export function kickerRoom(history: readonly PastKickerStartup[], n: number, teams: number): KickerRoom | null {
  if (!(n >= 1) || !(teams >= 1)) return null;
  const at: number[] = [];
  for (const h of history) {
    const ks = h.kickerPickNos;
    if (!(h.teams >= 1) || ks.length === 0) continue;
    // The same share of a round there: kicker n of 12 teams is kicker n of 12, kicker 6 of 10 is kicker 7.2 of 12.
    const m = (n * h.teams) / teams;
    if (m < 1 || m > ks.length) continue;
    const lo = Math.floor(m), hi = Math.ceil(m);
    const pick = ks[lo - 1] + (ks[hi - 1] - ks[lo - 1]) * (m - lo);
    at.push((pick * teams) / h.teams);
  }
  if (at.length === 0) return null;
  const pickNo = Math.max(1, Math.round(medianOf(at)));
  const round = Math.ceil(pickNo / teams);
  return {
    pickNo, slot: slotLabel(round, pickNo - (round - 1) * teams),
    from: Math.round(Math.min(...at)), to: Math.round(Math.max(...at)), drafts: at.length,
  };
}
