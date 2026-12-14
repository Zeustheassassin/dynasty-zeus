// ============================================================
// Which pick a real draft pick was (D8d of the 2026-12-13 depth chart picks
// plan). Pure, client-safe. CollegeFootballData lists a draft's picks by
// number and the team that made them, never the team each pick started
// with; a draft add tied to a pick names it by that team (p<round>t<original>,
// lib/depthChartBuilder.ts). So when the draft is stored, each pick is given
// its original team (cfd_draft_picks.original_team_id, migration 143) from:
//   the order   the final order from the season's games (lib/nflDraftOrder.ts,
//               D8b): the team at each slot of each round;
//   the owners  Wikipedia's draft page (lib/nflDraftPicks.ts): who held each
//               pick going into the draft.
// The pick at number n of a round is the pick of the team at slot n: a
// draft-day trade moves who makes a pick, never its place (checked on the
// 2026 draft: DAL at 11 was MIA's pick, HOU at 26 BUF's, NE at 28 HOU's,
// none of them on the page's trade list). Two things move a place:
//   a forfeited pick  every later pick of the round moves up a number. Read
//               off the owners: a shift is taken only where, from that pick
//               to the end of the round, the teams making the picks match
//               the owners of the shifted slots clearly better (SHIFT_COST);
//   a tie the order breaks by a stand-in  (D8b: point differential where the
//               NFL goes to division tiebreakers or a coin toss): within the
//               teams level on record and schedule, a pick made by the owner
//               of one of their picks is that one.
// Past the last slot (a compensatory pick), without a team, or with an order
// that isn't final: unknown, null. An unknown pick costs only exactness: a
// tied add whose pick isn't found is paired by its round, as before D8d.
// ============================================================

import type { DraftCapital } from "./nflDraftPicks";
import { PICKS_PER_ROUND, slotIn, type DraftOrder } from "./nflDraftOrder";

/** At most this many picks forfeited ahead of a pick within one round. */
export const MAX_SHIFT = 2;
/** What a shift costs, in picks whose maker matches the shifted slot's owner and not the unshifted one's. */
export const SHIFT_COST = 2.5;

/** The part of a stored pick this reads. */
export interface PickForOriginal {
  overall: number;
  round: number;
  /** Its number within the round (CFD's `pick`). */
  pick: number;
  nfl_team_id: number | null;
}

type Order = Pick<DraftOrder, "year" | "basis" | "order" | "rotations" | "unbroken">;

/**
 * overall → the team the pick started with, or null when it can't be told. Empty when the order isn't the final one
 * (the Super Bowl not played: slots still moving) or is another draft's. `capital` null (the page wasn't read): the
 * order alone, no shifts.
 */
export function pickOriginals(
  picks: readonly PickForOriginal[],
  order: Order | null,
  capital: Pick<DraftCapital, "year" | "teams"> | null,
  year: number,
): Map<number, number | null> {
  const out = new Map<number, number | null>();
  if (!order || order.basis !== "final" || order.year !== year) return out;
  const ownerOf = new Map<string, number>(); // `${round}:${original}` → owner going into the draft
  if (capital && capital.year === year) {
    for (const t of capital.teams) for (const p of t.picks) if (p.year === year) ownerOf.set(`${p.round}:${p.original}`, t.teamId);
  }
  const rounds = new Map<number, PickForOriginal[]>();
  for (const p of picks) (rounds.get(p.round) ?? rounds.set(p.round, []).get(p.round)!).push(p);

  for (const [round, list] of rounds) {
    const real = [...list].sort((a, b) => a.pick - b.pick);
    // Slot → original team, and its owner going into the draft (null = not known).
    const slotTeam: (number | null)[] = Array(PICKS_PER_ROUND + 1).fill(null);
    for (const t of order.order) { const s = slotIn(order, t, round); if (s != null) slotTeam[s] = t; }
    const owner = (s: number) => (s >= 1 && s <= PICKS_PER_ROUND && slotTeam[s] != null ? ownerOf.get(`${round}:${slotTeam[s]}`) ?? null : null);
    const matches = (p: PickForOriginal, k: number) => (p.nfl_team_id != null && owner(p.pick + k) === p.nfl_team_id ? 1 : 0);

    // The shift at each pick: non-decreasing through the round (a forfeit moves every later pick), chosen to match the
    // most makers to owners, each step up costing SHIFT_COST. With no owners known every shift scores 0: none taken.
    const n = real.length;
    const best: number[][] = Array.from({ length: n + 1 }, () => Array(MAX_SHIFT + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let k = MAX_SHIFT; k >= 0; k--) {
        const stay = matches(real[i], k) + best[i + 1][k];
        const up = k < MAX_SHIFT ? best[i][k + 1] - SHIFT_COST : -Infinity;
        best[i][k] = Math.max(stay, up);
      }
    }
    let k = 0;
    const shiftAt: number[] = [];
    for (let i = 0; i < n; i++) {
      while (k < MAX_SHIFT && best[i][k + 1] - SHIFT_COST > matches(real[i], k) + best[i + 1][k]) k++;
      shiftAt.push(k);
    }

    const told: (number | null)[] = real.map((p, i) => {
      const s = p.pick + shiftAt[i];
      return p.nfl_team_id == null || p.pick > PICKS_PER_ROUND || s > PICKS_PER_ROUND ? null : slotTeam[s];
    });

    // Teams level on record and schedule: their slots are right as a set, the order within them a stand-in's. A pick
    // made by the owner of exactly one of the set's picks is that pick.
    for (const group of order.unbroken) {
      const set = group.filter((t) => slotIn(order, t, round) != null);
      const idx = real.map((_, i) => i).filter((i) => told[i] != null && set.includes(told[i]!));
      if (idx.length < 2) continue;
      const left = new Set(idx.map((i) => told[i]!));
      const fixed = new Map<number, number>();
      for (const i of idx) {
        const mine = [...left].filter((t) => ownerOf.get(`${round}:${t}`) === real[i].nfl_team_id);
        if (mine.length === 1) { fixed.set(i, mine[0]); left.delete(mine[0]); }
      }
      // The rest keep the order's slots among what's left, in pick order.
      const rest = [...left].sort((a, b) => (slotIn(order, a, round) ?? 0) - (slotIn(order, b, round) ?? 0));
      for (const i of idx) told[i] = fixed.get(i) ?? rest.shift() ?? null;
    }

    real.forEach((p, i) => out.set(p.overall, told[i]));
  }
  return out;
}
