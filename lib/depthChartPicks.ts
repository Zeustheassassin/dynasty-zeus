// ============================================================
// The coming draft's picks by identity (D8c of the 2026-12-13 depth chart
// picks plan). Pure, client-safe. A draft add tied to a pick names the pick by
// its round and the team it started with (lib/depthChartBuilder.ts pickKey);
// this finds where that pick stands today: who holds it and its projected
// number (D8b's order, lib/nflDraftOrder.ts). The page shows it; the model
// reads a tied add at that number (lib/projections/depthChartRead.ts). After
// the draft (D8d), pickUses says what each pick was used on.
// ============================================================

import type { ContractSituationResponse, PickSlot } from "./contractSituation";
import { pickKey, pickRefOf, type PickRef } from "./depthChartBuilder";
import { draftSkillPosition, type DraftPickRow } from "./nflDraft";
import { pickLabel } from "./nflDraftOrder";
import type { RoomPos } from "./nflRooms";

export interface PickPlace {
  /** The team holding the pick now. */
  holder: number;
  slot: PickSlot;
}

/** Pick key → where it stands, for the chart's season's draft (the draft the season's rookies come from). Empty when
 *  the situation isn't read or doesn't list that draft's picks. */
export function pickIndex(situation: Pick<ContractSituationResponse, "teams"> | null | undefined, season: number): Map<string, PickPlace> {
  const out = new Map<string, PickPlace>();
  for (const t of situation?.teams ?? []) {
    for (const slot of t.picks.find((p) => p.year === season)?.list ?? []) {
      // A compensatory pick has its own key (p5t9c1): keyed without it, it took the place of the team's own pick in
      // that round (so that pick was missing from the room's lists and read at the comp pick's number).
      out.set(pickKey(pickRefOf(slot)), { holder: t.teamId, slot });
    }
  }
  return out;
}

/** "1.07" when the order is known, else "R5" (round only). */
export const pickRefLabel = (p: PickRef, place: PickPlace | undefined) => pickLabel(p.round, place?.slot.overall ?? null);

// ── After the draft (D8d) ─────────────────────────────────────────────────

/** What a pick was used on, once its draft is in. */
export interface PickUse {
  /** The team that made it. */
  teamId: number;
  round: number;
  overall: number;
  name: string;
  /** Its room (QB / RB / WR / TE), null for any other position. */
  pos: RoomPos | null;
  /** CFD's position, e.g. "Offensive Tackle". */
  position: string;
}

/** Pick key (p<round>t<original>) → what it was used on: every stored pick whose original team is known (migration
 *  143). Empty for a draft stored without them. */
export function pickUses(rows: readonly Pick<DraftPickRow, "round" | "overall" | "nfl_team_id" | "position" | "name" | "original_team_id">[]): Map<string, PickUse> {
  const out = new Map<string, PickUse>();
  for (const r of rows) {
    if (r.original_team_id == null || r.nfl_team_id == null) continue;
    out.set(pickKey({ round: r.round, original: r.original_team_id }), {
      teamId: r.nfl_team_id, round: r.round, overall: r.overall, name: r.name, pos: draftSkillPosition(r.position), position: r.position,
    });
  }
  return out;
}

/** The real pick's label: "1.07". */
export const usedLabel = (u: Pick<PickUse, "round" | "overall">) => pickLabel(u.round, u.overall);
