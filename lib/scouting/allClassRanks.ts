// The Big Board's rank across every class (the user's ask, 2026-12-28): with
// Class on All, OVR and POS read one ladder for all the classes together and
// not each class's own #1, #2, #3 side by side.
//
// OVR and POS are saved per class, so there is no saved rank to read across
// them. The Pre grade is the one scale every class shares (it mirrors the
// Dynasty Score on the curve), so the ladder is Pre grade, best first: overall
// across positions, and within his position. Worked out on the board, never
// saved. A prospect without a Pre grade has no place on it. Ties keep the
// order of the rank he holds in his class, then name.

import type { Prospect } from "../types";

type RankedProspect = Pick<Prospect, "id" | "name" | "position" | "overall_rank" | "personal_rank">;

export interface AllClassRank {
  /** His place among every class's prospects by Pre grade, every position together. */
  overall: number;
  /** His place among every class's prospects at his position by Pre grade. */
  position: number;
}

export function allClassRanks<T extends RankedProspect>(
  prospects: readonly T[],
  gradeOf: (p: T) => number | null | undefined,
): Map<string, AllClassRank> {
  const grade = new Map<string, number>();
  const graded: RankedProspect[] = [];
  for (const p of prospects) {
    const g = gradeOf(p);
    if (g == null || !Number.isFinite(g)) continue;
    grade.set(p.id, g);
    graded.push(p);
  }
  const order = (field: "overall_rank" | "personal_rank") => (a: RankedProspect, b: RankedProspect) =>
    grade.get(b.id)! - grade.get(a.id)!
    || (a[field] ?? Infinity) - (b[field] ?? Infinity)
    || a.name.localeCompare(b.name)
    || a.id.localeCompare(b.id);
  const out = new Map<string, AllClassRank>();
  [...graded].sort(order("overall_rank")).forEach((p, i) => out.set(p.id, { overall: i + 1, position: 0 }));
  const byPos = new Map<string, RankedProspect[]>();
  for (const p of graded) {
    const g = byPos.get(p.position);
    if (g) g.push(p); else byPos.set(p.position, [p]);
  }
  for (const g of byPos.values()) {
    g.sort(order("personal_rank")).forEach((p, i) => { out.get(p.id)!.position = i + 1; });
  }
  return out;
}
