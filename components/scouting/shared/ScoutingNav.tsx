"use client";
// How a prospect's page finds its way around Scouting (site revamp R18). ScoutingHub provides it; the shared
// charting board (ChartingBoard.tsx) reads it for the breadcrumb, the "3 of 154" step buttons, and to tell the hub
// his page is open, so the hub can take its own title and tab rows away while he is.
import { createContext, useContext } from "react";
import type { Prospect } from "../../../lib/types";
import type { CollegeStatusKind } from "../../../lib/scouting/collegeStatus";

export interface ProspectPlace {
  /** His place among his position's prospects in his class, in your rank order (from 0). */
  index: number;
  total: number;
  prev: Prospect | null;
  next: Prospect | null;
}

export interface ScoutingNav {
  /** Where Back goes: the tab he was opened from ("Big Board", "Chart Next"), else "Prospects". */
  backLabel: string;
  /** A prospect's page opened (or, with null, closed). */
  setOpen: (prospect: Prospect | null) => void;
  /** Where he stands among his position's prospects in his class; null when he isn't on file. */
  place: (prospect: Prospect) => ProspectPlace | null;
  /** Open another prospect's page in place of this one (Back still returns to where the first was opened from). */
  step: (prospect: Prospect) => void;
  /** Declared / Returning / Transferred (migration 140), for the control on his page: the cycle in view and the
   *  hub's saves. `off`: the migration isn't applied, so nothing can be saved. */
  collegeStatus?: {
    cycle: number;
    setStatus: (prospectId: string, kind: CollegeStatusKind, on: string | null, to?: string | null) => Promise<boolean>;
    clear: (prospectId: string) => Promise<boolean>;
    off: boolean;
  };
}

export const ScoutingNavContext = createContext<ScoutingNav | null>(null);

/** The hub's navigation, or null outside Scouting (a board drawn on its own, a test). */
export function useScoutingNav(): ScoutingNav | null {
  return useContext(ScoutingNavContext);
}

/**
 * His position's prospects in his class, in your rank order (unranked after, by name), and his neighbours in it.
 * Pure, so the hub and its tests share it.
 */
export function prospectPlace(prospects: readonly Prospect[], prospect: Prospect): ProspectPlace | null {
  const list = prospects
    .filter((p) => p.position === prospect.position && p.draft_class_year === prospect.draft_class_year)
    .sort((a, b) => {
      const ra = a.personal_rank ?? Number.POSITIVE_INFINITY;
      const rb = b.personal_rank ?? Number.POSITIVE_INFINITY;
      return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
    });
  const index = list.findIndex((p) => p.id === prospect.id);
  if (index < 0) return null;
  return { index, total: list.length, prev: list[index - 1] ?? null, next: list[index + 1] ?? null };
}
