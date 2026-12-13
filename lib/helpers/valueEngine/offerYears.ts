// ============================================================
// An offer, season by season (stage W6 of the 2026-12-12 competitor sweep:
// the numbers behind W8's year split). Pure.
// ============================================================
// The value engine already reads what a trade does to each team's lineup in
// each of the three seasons (engine.ts `SideRead.lineup.years`, points a
// week with the bench counted): the change a card shows. This says what the
// trade does to where each team stands: its rank, title share, margin to the
// bar and window, before and after, on the one three-season table the app
// keeps (../direction/threeYears.ts, Direction's own numbers).
//
// After = the table as it would read once the trade is made. Since
// 2026-12-13 Direction's strength is the engine's own lineup (every player's
// chance to play counted, the bench filling in, plus what the picks add:
// ../direction/horizons.ts teamStrength, the same numbers to the digit,
// scripts/model/three-years-check.ts), so each team's strength after is its
// strength before plus the engine's change, laid over the table. Two things
// are held as they are:
//   - every pick's projected slot (the engine holds them too; a trade that
//     makes a team weaker really moves its own picks up a little)
//   - this season's title odds where they are the Simulator's: after is the
//     engine's title guide (./titleGuide.ts), the only read of it short of
//     running the Simulator
// Until then Direction read a best lineup with no bench, and a bench piece
// moved the engine's change and not the table (the lean W6 measured).
// ============================================================

import type { LeagueDirections } from "../direction/leagueDirection";
import { leagueThreeYears, type TeamThreeYears, type ThreeYearShift } from "../direction/threeYears";
import type { DirectionModel } from "../direction/teamDirection";
import type { SideRead, TradeRead, ValueEngine } from "./engine";

export interface OfferSideYears {
  rosterId: number;
  /** The trade's change in lineup points a week in each season, as the engine reads it (what the cards show). */
  change: [number, number, number];
  /** The change in the table's strength: what moves the rank and the title share. Direction's strength is the
   *  engine's lineup (2026-12-13), so it is `change`; kept apart for a screen that names it. */
  strength: [number, number, number];
  before: TeamThreeYears;
  after: TeamThreeYears;
}

export interface OfferYears {
  seasons: [number, number, number];
  a: OfferSideYears;
  b: OfferSideYears;
}

/**
 * What a read side's trade does to its strength on the three-season table: the engine's change in its lineup, picks
 * included (Direction's strength is the engine's lineup). Null for a team the engine doesn't hold.
 */
export function strengthChange(engine: ValueEngine, side: Pick<SideRead, "rosterId" | "lineup">): [number, number, number] | null {
  if (!engine.team(side.rosterId)) return null;
  return [...side.lineup.years] as [number, number, number];
}

// The table before a trade is the same for every offer in a league: read once a Direction (the Finder's board reads
// dozens of offers on one).
const BEFORE = new WeakMap<LeagueDirections, ReturnType<typeof leagueThreeYears>>();
function beforeOf(directions: LeagueDirections, model?: DirectionModel): ReturnType<typeof leagueThreeYears> {
  if (model) return leagueThreeYears(directions, { model });
  let table = BEFORE.get(directions);
  if (!table) { table = leagueThreeYears(directions); BEFORE.set(directions, table); }
  return table;
}

/** An offer's three seasons on the Direction the engine itself was built on (W8's screens): never another league's. */
export function engineOfferYears(engine: ValueEngine, read: TradeRead | null): OfferYears | null {
  return read ? offerYears(engine.directions, engine, read) : null;
}

/**
 * Both teams' three seasons before and after a trade the engine has read. Null when the Direction handed in isn't
 * the engine's (another league, or one built on other lines) or doesn't hold both teams.
 */
export function offerYears(directions: LeagueDirections, engine: ValueEngine, read: TradeRead, model?: DirectionModel): OfferYears | null {
  if (directions.season !== engine.season || directions.mode !== engine.mode || directions.source !== engine.source) return null;
  if (!directions.teams.has(read.a.rosterId) || !directions.teams.has(read.b.rosterId)) return null;
  const moved = { a: strengthChange(engine, read.a), b: strengthChange(engine, read.b) };
  if (!moved.a || !moved.b) return null;
  const shiftOf = (side: SideRead, strength: [number, number, number]): ThreeYearShift => ({ strength, simTitle: side.title?.after ?? null });
  const before = beforeOf(directions, model);
  const after = leagueThreeYears(directions, {
    model, shift: new Map([[read.a.rosterId, shiftOf(read.a, moved.a)], [read.b.rosterId, shiftOf(read.b, moved.b)]]),
  });
  const side = (s: SideRead, strength: [number, number, number]): OfferSideYears => ({
    rosterId: s.rosterId, change: [...s.lineup.years] as [number, number, number], strength,
    before: before.teams.get(s.rosterId)!, after: after.teams.get(s.rosterId)!,
  });
  return { seasons: before.seasons, a: side(read.a, moved.a), b: side(read.b, moved.b) };
}
