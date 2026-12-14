// ============================================================
// A room's needs on the user's depth chart (D8b of the 2026-12-13 depth chart
// picks plan). Pure, client-safe. Shown only: it decides nothing, and the
// model doesn't read it.
// ============================================================
// The user, 12/13: "list every potential pick a team has ... as well as team
// needs", so he can say "at this spot they might draft this position". Read
// from his chart (lib/depthChartBuilder.ts: his order, who he has leaving),
// the contracts (when a starter's deal ends) and ages, per room:
//   * a starting place with nobody in it;
//   * a starter on Sleeper's chart (order 1, or half his team's snaps last
//     season) he has leaving;
//   * a player in a starting place at or past NEED_AGE for the position, or
//     whose deal ends before the chart's season (and no Stays call) or after
//     it (arrivals are left out: their old deal says nothing);
//   * at QB, a starter 31 or older with no QB under 31 behind him (his QB
//     room rule: established QBs under ~31, feedback_startup_advice_qb_room).
// A draft add in a starting place is his own answer to the need: not flagged.
// ============================================================

import { DEPTH_CHART_STARTERS } from "./helpers/depthChart";
import { placeLabel, teamAbbr, type ChartPlayer, type RoomLadder } from "./depthChartBuilder";
import type { RoomPos } from "./nflRooms";

/** A starter this old or older is flagged (age on Sept 1 of the chart's season). */
export const NEED_AGE: Readonly<Record<RoomPos, number>> = { QB: 33, RB: 28, WR: 30, TE: 31 };
/** At QB: a starter this old or older with no QB younger behind him is flagged. */
export const QB_YOUNG_UNDER = 31;
/** A player leaving counts as a starter with this share of his team's snaps last season (when Sleeper doesn't start him). */
export const STARTER_SHARE = 0.5;

/** What the needs read about a player beyond the chart. */
export interface NeedFacts {
  /** On Sept 1 of the chart's season, whole years; null when unknown. */
  age: number | null;
  /** The last season his deal runs; null when no contract row. */
  endYear: number | null;
}

/** Age in whole years on Sept 1 of `season`, from "YYYY-MM-DD"; null when unreadable. */
export function ageOnSept1(birthDate: string | null | undefined, season: number): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return season - y - (mo > 9 || (mo === 9 && d > 1) ? 1 : 0);
}

const wasStarter = (p: ChartPlayer) => p.order === 1 || (p.share ?? 0) >= STARTER_SHARE;

/** The room's needs, in words (see the header); [] when none. */
export function roomNeeds(room: RoomLadder, season: number, facts: (id: string) => NeedFacts): string[] {
  const out: string[] = [];
  const spots = DEPTH_CHART_STARTERS[room.pos];

  for (const { player, to } of room.leaving) {
    if (wasStarter(player)) out.push(`${player.name} leaving${to != null ? ` → ${teamAbbr(to)}` : ", team unknown"}`);
  }
  const empty = spots - Math.min(spots, room.entries.length);
  if (empty > 0) {
    out.push(room.pos === "WR"
      ? `nobody at ${Array.from({ length: empty }, (_, i) => placeLabel("WR", spots - empty + i)).join(", ")}`
      : "no starter");
  }

  room.entries.slice(0, spots).forEach((e, i) => {
    if (e.kind !== "player") return;
    const { player: p } = e;
    const f = facts(p.id);
    const parts: string[] = [];
    if (f.age != null && f.age >= NEED_AGE[room.pos]) parts.push(`${f.age}`);
    if (e.arrivingFrom === undefined && f.endYear != null) {
      if (f.endYear < season && p.call !== "stays") parts.push(`unsigned for ${season}`);
      else if (f.endYear === season) parts.push(`deal ends after ${season}`);
    }
    if (parts.length) out.push(`${room.pos === "WR" ? `${placeLabel("WR", i)}: ` : ""}${p.name} (${parts.join(", ")})`);
  });

  if (room.pos === "QB") {
    const first = room.entries[0];
    const age = first?.kind === "player" ? facts(first.player.id).age : null;
    if (age != null && age >= QB_YOUNG_UNDER) {
      const younger = room.entries.slice(1).some((e) => e.kind === "draft" || (facts(e.player.id).age ?? 99) < QB_YOUNG_UNDER);
      if (!younger) out.push(`no QB under ${QB_YOUNG_UNDER} behind him`);
    }
  }
  return out;
}
