// ============================================================
// The Sunday lineup-holes phone alert (stage W9 of the 2026-12-12 competitor
// sweep). Pure.
// ============================================================
// A hole is the To-Do's "empty slot" (lib/helpers/lineupStatus.ts
// `emptySlots`): a starting slot the Lineup Coach can only fill with a player
// on bye or ruled out, or with no one, so nothing short of an add helps. A
// slot whose game has started is past fixing and isn't one. The cron
// (app/api/cron/lineup-holes) reads every league's holes on Sunday morning
// and sends one push a league that has a new one; this file says which
// leagues are left out, what each push says and what push_sent keeps.
//
// Left out, as the To-Do leaves them out or more:
//   - the To-Do's "empty slot" kind switched off on Settings (no push at all)
//   - a league where the user's team is tanking (the To-Do's own read, as
//     the app last saved it: AppSettings.todoTanking): "a tanking team with
//     one startable RB is left that way on purpose" (R15a)
//   - a league where the user's team has no game this week (out of the
//     playoffs: Sleeper gives the roster no matchup_id). The To-Do still
//     lists those; a push for a week that doesn't count is noise.
//
// push_sent keeps one ref a hole, `<league>:<season>:<week>:<slot>:<player or
// none>:<n>` (the To-Do's own key, with the week), so a later run the same
// Sunday pushes a league again only for a hole it hadn't seen (a starter
// ruled inactive at 11:30), never the same hole twice.
// ============================================================
import { lineupSlotLabel } from "./lineup";
import { buildRouteSearch } from "../siteNav";
import type { LineupStatusEmptySlot } from "../types";

export const LINEUP_HOLE_KIND = "lineup_hole";

export type LineupHoleSkip = "tanking" | "no game";

/** Why a league gets no push this week (null: it is read). `hasGame` null = unknown (the matchup read failed): read. */
export function lineupHoleSkip(input: { tanking: boolean; hasGame: boolean | null }): LineupHoleSkip | null {
  if (input.hasGame === false) return "no game";
  if (input.tanking) return "tanking";
  return null;
}

/** Each hole's ref, in emptySlots order: the To-Do's key (`<slot>:<player or none>:<n>`) with the league and week. */
export function lineupHoleRefs(leagueId: string, season: string | number, week: number, emptySlots: readonly LineupStatusEmptySlot[]): string[] {
  const seen = new Map<string, number>();
  return emptySlots.map((empty) => {
    const slotKey = `${empty.slot}:${empty.playerId ?? "none"}`;
    const n = seen.get(slotKey) ?? 0;
    seen.set(slotKey, n + 1);
    return `${leagueId}:${season}:${week}:${slotKey}:${n}`;
  });
}

/** Where the alert opens: the league's page with Suggested Starters open. `via=alert` lets it open there on a new
 *  visit too (app/hooks/useHubRouting.ts). */
export const lineupHoleUrl = (leagueId: string): string =>
  `/${buildRouteSearch("LEAGUES", "LEAGUE", leagueId, "rosters.starters")}&via=alert`;

/** One hole in a few words, as the To-Do item's title says it: "No one at FLEX", "Kelce on bye at TE",
 *  "Kelce out at TE (Doubtful)". */
export function lineupHoleText(empty: LineupStatusEmptySlot, name: (id: string) => string, statusOf: (id: string) => string): string {
  const slot = lineupSlotLabel(empty.slot);
  if (empty.reason === "none" || !empty.playerId) return `No one at ${slot}`;
  if (empty.reason === "bye") return `${name(empty.playerId)} on bye at ${slot}`;
  const status = statusOf(empty.playerId);
  return `${name(empty.playerId)} out at ${slot}${status && status.toLowerCase() !== "out" ? ` (${status})` : ""}`;
}

export interface LineupHolePush {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** The league's push, naming every hole it has now (the new ones and any already pushed). Null with no hole. */
export function lineupHolePush(input: {
  leagueId: string;
  leagueName: string;
  emptySlots: readonly LineupStatusEmptySlot[];
  name: (id: string) => string;
  statusOf: (id: string) => string;
}): LineupHolePush | null {
  const { leagueId, emptySlots } = input;
  if (!emptySlots.length) return null;
  const holes = emptySlots.map((e) => lineupHoleText(e, input.name, input.statusOf));
  return {
    title: `${emptySlots.length === 1 ? "Lineup hole" : `${emptySlots.length} lineup holes`} · ${input.leagueName || "Your league"}`,
    body: `${holes.join(" · ")}. No one else on the roster fits: add a player in Sleeper.`,
    url: lineupHoleUrl(leagueId),
    // One notification a league on the phone: a second push the same Sunday replaces the first.
    tag: `lineup-hole-${leagueId}`,
  };
}
