// ============================================================
// What a trade does to a roster's cuts (site revamp R9; the user, 2026-12-03:
// "As we get closer to the end of the season and the trade deadline we need
// to take into account the Roster Crunch even more. It's easier to
// consolidate players in the regular season than it is during the offseason
// when everyone is more conscious of roster sizes. I still see a ton of 1 for
// 2's on teams that have real legit players over the roster crunch in that
// 600+ value range" — in Easy Company he has to cut Adam Randall, Isaac TeSlaa
// and Cyrus Allen, "all guys who have trade value"). Pure.
//
// Two reads, the bigger one counts:
//   now      the roster's open spots today: a trade bringing more players
//            than there is room for costs the cheapest ones it would cut
//   crunch   the Roster Crunch (lib/helpers/rosterCrunch.ts): next season's
//            roster with every IR player back and the next draft's picks in,
//            against the active and taxi spots. A trade that takes on a body
//            makes the cut after the ones already due; one that sends a body
//            out saves the last of them. Counted at a weight that rises
//            through the regular season to the whole of it at the league's
//            trade deadline (and the whole of it out of season): early on
//            the extra player can still be consolidated away, after the
//            deadline he can't. The weight's shape is my reading of the
//            user's words, not fitted.
// A saved cut is a credit (the value stays on the roster); a cut forced today
// never is.
// ============================================================

import type { ValueEngine, EngineAsset } from "../valueEngine/engine";
import type { SleeperDraft, SleeperPlayer, SleeperRoster, SleeperTradedPick } from "../../types";
import { getRosterCrunchCount } from "../rosterCrunch";

/** The crunch's weight in week 1 of the regular season; it rises in a line to 1 at the trade deadline. */
export const CRUNCH_WEIGHT_FROM = 0.25;
/** The deadline read when a league has none set: the last week trades usually go through. */
export const CRUNCH_DEFAULT_DEADLINE = 13;

/** One roster's crunch: next season's open spots (negative: that many must be cut) and the draft whose picks count. */
export interface RosterCrunchRead { room: number; draftSeason: number }

export function crunchWeight(nflState: { week?: number | null; season_type?: string | null } | null | undefined, deadline: number | null): number {
  const week = Number(nflState?.week ?? 0);
  if (nflState?.season_type !== "regular" || !(week >= 1)) return 1;
  const end = Math.max(2, deadline ?? CRUNCH_DEFAULT_DEADLINE);
  if (week >= end) return 1;
  return CRUNCH_WEIGHT_FROM + ((1 - CRUNCH_WEIGHT_FROM) * (week - 1)) / (end - 1);
}

/** The values of the cheapest `n` players a roster would cut (players the engine prices only: kickers, defenses and
 *  the like aren't on the Roster Crunch list). */
function cheapest(engine: ValueEngine, ids: readonly string[], n: number): number {
  if (n <= 0) return 0;
  const values = ids.flatMap((id) => { const a = engine.player(id); return a ? [a.market] : []; }).sort((a, b) => a - b);
  return values.slice(0, n).reduce((s, v) => s + v, 0);
}

/**
 * What the trade costs a roster in cuts (negative: a cut it saves). `gives` / `gets` are the pieces moving out and
 * in, `open` today's open active spots (null: not known), `crunch` its Roster Crunch with the weight for the week.
 */
export function rosterCutCost(
  engine: ValueEngine, rosterId: number, gives: readonly EngineAsset[], gets: readonly EngineAsset[],
  open: number | null | undefined, crunch?: (RosterCrunchRead & { weight: number }) | null,
): number {
  const players = (list: readonly EngineAsset[]) => list.flatMap((a) => (a.kind === "player" ? [a.id] : []));
  const outIds = players(gives), inIds = players(gets);
  const out = new Set(outIds);
  const before = engine.team(rosterId)?.players ?? [];
  const after = [...before.filter((id) => !out.has(id)), ...inIds];

  let now = 0;
  if (open != null) {
    const over = inIds.length - outIds.length - Math.max(0, open);
    if (over > 0) now = cheapest(engine, after, over);
  }
  if (!crunch || !(crunch.weight > 0)) return now;

  const bodies = (list: readonly EngineAsset[]) => list.filter((a) => a.kind === "player" || a.season === crunch.draftSeason).length;
  const cutsBefore = Math.max(0, -crunch.room);
  const cutsAfter = Math.max(0, -(crunch.room - (bodies(gets) - bodies(gives))));
  if (cutsAfter === cutsBefore) return now;
  const change = crunch.weight * (cheapest(engine, after, cutsAfter) - cheapest(engine, before, cutsBefore));
  return change >= 0 ? Math.max(now, change) : now + change;
}

/**
 * A trade that sends bodies out of a roster over its crunch may be this small (the bigger side's value). Everywhere
 * else the board's floor is GeneratorModel.minPackage (1,000). The user, 2026-12-03: "I don't want to cut a player
 * valued at a 4th, I want to trade for a 4th if I can. Why bleed value when you can just transfer it over to a later
 * season": a player on the cut list for a pick in a later draft keeps the value and frees the spot.
 */
export const CRUNCH_MIN_PACKAGE = 400;

/** One roster's cut line, read once a board: the crunch and the roster's player values, cheapest first. */
export interface CutLine extends RosterCrunchRead { weight: number; sorted: number[] }

export function cutLine(engine: ValueEngine, rosterId: number, crunch: (RosterCrunchRead & { weight: number }) | null | undefined): CutLine | null {
  if (!crunch || !(crunch.weight > 0)) return null;
  const sorted = (engine.team(rosterId)?.players ?? []).flatMap((id) => { const a = engine.player(id); return a ? [a.market] : []; }).sort((a, b) => a - b);
  return { ...crunch, sorted };
}

/** Bodies a list of pieces puts on a roster next season: players, and picks of the draft the crunch counts. */
export const crunchBodies = (assets: readonly EngineAsset[], draftSeason: number): number =>
  assets.filter((a) => a.kind === "player" || a.season === draftSeason).length;

/** The quick read of the crunch for the board's first pass: `delta` more bodies (negative: fewer) cost the next cuts
 *  above the line, or save the last ones below it, whoever moves. Positive = a cost. */
export function cutShift(line: CutLine | null, delta: number): number {
  if (!line || delta === 0) return 0;
  const before = Math.max(0, -line.room), after = Math.max(0, -(line.room - delta));
  if (after === before) return 0;
  const sum = (from: number, to: number) => line.sorted.slice(from, to).reduce((s, v) => s + v, 0);
  return line.weight * (after > before ? sum(before, after) : -sum(after, before));
}

/**
 * Every roster's crunch in one league, for the board (null: the league's traded picks or drafts aren't read, so the
 * crunch can't be: today's open spots only).
 */
export function leagueCrunch(
  entry: { league: Parameters<typeof getRosterCrunchCount>[0] & { settings?: { trade_deadline?: number | null } | null }; rosters: Parameters<typeof getRosterCrunchCount>[2] & SleeperRoster[]; tradedPicks?: SleeperTradedPick[]; drafts?: SleeperDraft[]; startup?: Parameters<typeof getRosterCrunchCount>[7] } | null | undefined,
  players: Record<string, SleeperPlayer>,
  nflState: { week?: number | null; season_type?: string | null; season?: string | null } | null | undefined,
): ((rosterId: number) => (RosterCrunchRead & { weight: number }) | null) | null {
  if (!entry || !entry.tradedPicks || !entry.drafts || entry.rosters.length < 2) return null;
  const raw = Number(entry.league.settings?.trade_deadline);
  const weight = crunchWeight(nflState, Number.isFinite(raw) && raw > 0 && raw < 99 ? raw : null);
  const out = new Map<number, RosterCrunchRead & { weight: number }>();
  for (const r of entry.rosters) {
    const c = getRosterCrunchCount(entry.league, r, entry.rosters, entry.tradedPicks, entry.drafts, players, undefined, entry.startup);
    const draftSeason = Number(c.draftSeason);
    if (Number.isFinite(draftSeason)) out.set(Number(r.roster_id), { room: c.room, draftSeason, weight });
  }
  return (rosterId) => out.get(rosterId) ?? null;
}
