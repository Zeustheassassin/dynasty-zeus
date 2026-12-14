// ============================================================
// The coming draft's picks by identity (D8c of the 2026-12-13 depth chart
// picks plan). Pure, client-safe. A draft add tied to a pick names the pick by
// its round and the team it started with (lib/depthChartBuilder.ts pickKey);
// this finds where that pick stands today: who holds it and its projected
// number (D8b's order, lib/nflDraftOrder.ts). The page shows it; the model
// reads a tied add at that number (lib/projections/depthChartRead.ts).
// ============================================================

import type { ContractSituationResponse, PickSlot } from "./contractSituation";
import { pickKey, type PickRef } from "./depthChartBuilder";
import { pickLabel } from "./nflDraftOrder";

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
      out.set(pickKey({ round: slot.round, original: slot.original }), { holder: t.teamId, slot });
    }
  }
  return out;
}

/** "1.07" when the order is known, else "R5" (round only). */
export const pickRefLabel = (p: PickRef, place: PickPlace | undefined) => pickLabel(p.round, place?.slot.overall ?? null);
