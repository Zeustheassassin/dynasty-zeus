// ============================================================
// The young players the user's scouting grade likes (site revamp R15b, the
// user's F-7, 12/02: they hold RB darts longer than the market says, and the
// app should know who they like for a player's first two or so pro seasons).
// A player linked to one of the user's prospects (Scouting → Sleeper Links)
// with a grade of LIKED_GRADE_MIN or better (Rotational and up: the top
// quarter of the 2026 class's 59 linked grades, read 12/03) is kept off every
// "your lowest" drop list through his second NFL season.
// Pure: hooks/useLikedYoungPlayers.ts reads the rows.
// ============================================================
import type { SleeperPlayer } from "../types";

/** The grade the user has to give a player for him to be held: Rotational (75.0) and up (lib/scouting/prospectGrade.ts). */
export const LIKED_GRADE_MIN = 75;
/** Held through his second season: Sleeper's years_exp is 0 as a rookie, 1 in year two. */
export const LIKED_MAX_YEARS_EXP = 1;

export interface LikedGradeRow {
  sleeper_id: string | null;
  draft_class_year: number;
  pre_draft_grade: number | string | null;
  post_draft_grade: number | string | null;
}

/** The user's grade on a row: after the NFL draft when given, else before (as the player card reads it). */
export function rowGrade(row: Pick<LikedGradeRow, "pre_draft_grade" | "post_draft_grade">): number | null {
  const raw = row.post_draft_grade ?? row.pre_draft_grade;
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Sleeper ids the user likes and who are still in their first two seasons. With no years_exp from Sleeper, the
 *  draft class stands in (this season's class or last season's). The newest class wins when one id is linked twice. */
export function likedYoungIds(
  rows: readonly LikedGradeRow[],
  players: Record<string, Pick<SleeperPlayer, "years_exp">>,
  season: number
): Set<string> {
  const newest = new Map<string, LikedGradeRow>();
  for (const row of rows) {
    if (!row.sleeper_id) continue;
    const had = newest.get(row.sleeper_id);
    if (!had || row.draft_class_year > had.draft_class_year) newest.set(row.sleeper_id, row);
  }
  const out = new Set<string>();
  for (const [id, row] of newest) {
    const grade = rowGrade(row);
    if (grade == null || grade < LIKED_GRADE_MIN) continue;
    const exp = players[id]?.years_exp;
    const young = exp != null ? exp <= LIKED_MAX_YEARS_EXP : row.draft_class_year >= season - LIKED_MAX_YEARS_EXP;
    if (young) out.add(id);
  }
  return out;
}
