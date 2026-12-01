// ============================================================
// Team strength from the projection model's longer views (stage 17 of the
// 2026-11-29 prediction-model plan; Power Rankings' model columns). Pure.
// ============================================================
//   rest of season  every week still ahead: the team's best lineup from its
//                   players' expected points that week (chance to play ×
//                   line, the league's scoring, the league's slots and
//                   flexes: pickLineupSlots), summed; the fantasy-playoff
//                   weeks (15-17) apart
//   next season     outside the regular season: the best lineup from each
//                   player's expected points a week next season (points a
//                   game × expected games ÷ 17), × 17
// Kickers, defenses and IDP slots have no model line and are left empty.
// ============================================================

import { computeLeagueFpts } from "../helpers/scoring";
import { pickLineupSlots } from "../helpers/lineup";
import { nextSeasonSummary, PLAYOFF_WEEKS, type NextSeasonRow, type RosRow } from "./outlook";
import type { ModelPosition } from "./playerLayer";

const MODEL_SLOT = /^(QB|RB|WR|TE|FLEX|SUPER_FLEX|REC_FLEX|WRRB_FLEX)$/;
const SEASON_WEEKS = 17;

/** The league's starting slots the model can fill (offense and the offensive flexes). */
export const modelLineupSlots = (rosterPositions: readonly string[] | null | undefined): string[] =>
  (rosterPositions ?? []).filter((s) => MODEL_SLOT.test(s));

export interface TeamOutlook {
  /** Rest of season: the best lineup's expected points over every week still ahead (next season's total out of season). */
  total: number;
  /** The fantasy-playoff weeks' share (null out of season). */
  playoff: number | null;
  /** Each player's expected points over the same horizon (the popup's list), and over the playoff weeks. */
  byPlayer: Map<string, number>;
  byPlayerPlayoff: Map<string, number>;
}

interface Cand { id: string; pos: ModelPosition; pts: number }

function bestLineup(slots: readonly string[], cands: Cand[]): number {
  const sorted = cands.filter((c) => c.pts > 0).sort((a, b) => b.pts - a.pts);
  let sum = 0;
  for (const i of pickLineupSlots(slots, sorted, (c) => c.pos)) if (i >= 0) sum += sorted[i].pts;
  return sum;
}

/** Rest of season for each team (rosters: roster id → its player ids, IR and taxi included). */
export function teamRestOfSeason(
  rosters: ReadonlyMap<number, readonly string[]>, ros: readonly RosRow[], scoring: Record<string, number>,
  slots: readonly string[], playoffWeeks: readonly number[] = PLAYOFF_WEEKS
): Map<number, TeamOutlook> {
  // Each player's expected points by week.
  const byId = new Map<string, { pos: ModelPosition; weeks: Map<number, number> }>();
  const allWeeks = new Set<number>();
  for (const r of ros) {
    if (!r.sleeperId) continue;
    const weeks = new Map<number, number>();
    for (const wk of r.weeks) {
      weeks.set(wk.w, wk.p * computeLeagueFpts(wk.st, scoring, r.pos));
      allWeeks.add(wk.w);
    }
    byId.set(r.sleeperId, { pos: r.pos, weeks });
  }
  const out = new Map<number, TeamOutlook>();
  for (const [rosterId, ids] of rosters) {
    let total = 0, playoff = 0;
    const byPlayer = new Map<string, number>(), byPlayerPlayoff = new Map<string, number>();
    for (const w of allWeeks) {
      const inPlayoffs = playoffWeeks.includes(w);
      const cands: Cand[] = [];
      for (const id of ids) {
        const p = byId.get(id);
        const pts = p?.weeks.get(w);
        if (!p || pts == null) continue;
        cands.push({ id, pos: p.pos, pts });
        byPlayer.set(id, (byPlayer.get(id) ?? 0) + pts);
        if (inPlayoffs) byPlayerPlayoff.set(id, (byPlayerPlayoff.get(id) ?? 0) + pts);
      }
      const week = bestLineup(slots, cands);
      total += week;
      if (inPlayoffs) playoff += week;
    }
    out.set(rosterId, { total, playoff, byPlayer, byPlayerPlayoff });
  }
  return out;
}

/** Next season for each team: the best lineup from expected points a week, × 17. */
export function teamNextSeason(
  rosters: ReadonlyMap<number, readonly string[]>, next: readonly NextSeasonRow[], scoring: Record<string, number>, slots: readonly string[]
): Map<number, TeamOutlook> {
  const weekly = new Map<string, { pos: ModelPosition; pts: number }>();
  for (const r of next) {
    if (!r.sleeperId) continue;
    const s = nextSeasonSummary(r, scoring);
    weekly.set(r.sleeperId, { pos: r.pos, pts: (s.ppg * Math.min(SEASON_WEEKS, s.games)) / SEASON_WEEKS });
  }
  const out = new Map<number, TeamOutlook>();
  for (const [rosterId, ids] of rosters) {
    const cands: Cand[] = [];
    const byPlayer = new Map<string, number>();
    for (const id of ids) {
      const p = weekly.get(id);
      if (!p) continue;
      cands.push({ id, pos: p.pos, pts: p.pts });
      byPlayer.set(id, p.pts * SEASON_WEEKS);
    }
    out.set(rosterId, { total: bestLineup(slots, cands) * SEASON_WEEKS, playoff: null, byPlayer, byPlayerPlayoff: new Map() });
  }
  return out;
}
