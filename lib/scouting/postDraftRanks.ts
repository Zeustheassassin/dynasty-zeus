// The Big Board's post-draft rank (the user's ask, 2026-12-07): each
// prospect's place in his class by Dynasty+, worked out on the board and never
// saved, to set beside the rank he holds now (OVR, or POS on a position tab).
//
// Ranks live per draft class, as OVR and POS do: overall across positions,
// and within his position. Only prospects with a Dynasty+ score are ranked;
// the rest have none. Ties keep the current rank's order, then name.

import type { Prospect } from "../types";
import { nflDraftOver } from "../helpers/draftClass";

type RankedProspect = Pick<Prospect, "id" | "name" | "position" | "draft_class_year" | "overall_rank" | "personal_rank">;

export interface PostDraftRank {
  /** His place in his class by Dynasty+, every position together. */
  overall: number;
  /** His place among his class's players at his position by Dynasty+. */
  position: number;
}

export function postDraftRanks(
  prospects: readonly RankedProspect[],
  plusOf: (id: string) => number | null | undefined,
): Map<string, PostDraftRank> {
  const plus = new Map<string, number>();
  for (const p of prospects) {
    const s = plusOf(p.id);
    if (s != null && Number.isFinite(s)) plus.set(p.id, s);
  }
  const byClass = new Map<number, RankedProspect[]>();
  for (const p of prospects) {
    if (!plus.has(p.id)) continue;
    const cls = byClass.get(p.draft_class_year);
    if (cls) cls.push(p); else byClass.set(p.draft_class_year, [p]);
  }
  const out = new Map<string, PostDraftRank>();
  for (const cls of byClass.values()) {
    const order = (field: "overall_rank" | "personal_rank") => (a: RankedProspect, b: RankedProspect) =>
      plus.get(b.id)! - plus.get(a.id)!
      || (a[field] ?? Infinity) - (b[field] ?? Infinity)
      || a.name.localeCompare(b.name);
    [...cls].sort(order("overall_rank")).forEach((p, i) => out.set(p.id, { overall: i + 1, position: 0 }));
    const byPos = new Map<string, RankedProspect[]>();
    for (const p of cls) {
      const g = byPos.get(p.position);
      if (g) g.push(p); else byPos.set(p.position, [p]);
    }
    for (const g of byPos.values()) {
      g.sort(order("personal_rank")).forEach((p, i) => { out.get(p.id)!.position = i + 1; });
    }
  }
  return out;
}

/** How many places Dynasty+ moves him: the rank he holds now less his post-draft rank (up is positive). */
export function rankMove(now: number | null | undefined, post: number | null | undefined): number | null {
  return now != null && now > 0 && post != null ? now - post : null;
}

// What the rank he holds now is set beside (the user, 12/08: "the PostRk should be PostRk before the Draft starts and
// then PreRank after the draft ends"; OVR is the Pre order before the draft and the Post order after it). Until his
// class's NFL draft is over (nflDraftOver) that is the post-draft rank above, a projection of where Dynasty+ will put
// him. From then on it is the rank he held going into the draft, prospects.draft_record (migration 121, frozen at
// round 1), so Move reads how far the user moved him once the picks were in. A class drafted before that record
// existed (2026) has no pre-draft rank.

export type CompareKind = "post" | "pre";

/** Which rank his class compares against: the post-draft rank until its draft is over, then the pre-draft rank. */
export function compareKind(draftClassYear: number, now: Date): CompareKind {
  return nflDraftOver(draftClassYear, now) ? "pre" : "post";
}

export interface CompareRank {
  kind: CompareKind;
  /** PostRk or PreRk; null when there is none (no Dynasty+, or no draft-eve record). */
  rank: number | null;
  /** Places climbed (positive) or fallen: the rank now less PostRk before the draft, PreRk less the rank now after. */
  move: number | null;
}

export function compareRank(
  p: Pick<Prospect, "draft_class_year" | "overall_rank" | "personal_rank" | "draft_record">,
  post: PostDraftRank | undefined,
  scope: "overall" | "position",
  now: Date,
): CompareRank {
  const held = scope === "overall" ? p.overall_rank : p.personal_rank;
  const kind = compareKind(p.draft_class_year, now);
  if (kind === "post") {
    const rank = post ? post[scope] : null;
    return { kind, rank, move: rankMove(held, rank) };
  }
  const saved = scope === "overall" ? p.draft_record?.ovr : p.draft_record?.pos_rank;
  const rank = saved != null && saved > 0 ? saved : null;
  return { kind, rank, move: rank != null && held != null && held > 0 ? rank - held : null };
}
