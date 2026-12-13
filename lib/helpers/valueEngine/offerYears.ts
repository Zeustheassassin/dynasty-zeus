// ============================================================
// An offer, season by season (stage W6 of the 2026-12-12 competitor sweep:
// the numbers behind W8's year split). Pure.
// ============================================================
// The value engine already reads what a trade does to each team's lineup in
// each of the three seasons (engine.ts `SideRead.lineup.years`, points a
// week with the bench counted): that stays the change a card shows. This
// says what the trade does to where each team stands: its rank, title share,
// margin to the bar and window, before and after, on the one three-season
// table the app keeps (../direction/threeYears.ts, Direction's own numbers).
//
// After = the table as it would read once the trade is made. Direction's
// strength is a team's best lineup from each player's points a week that
// season plus what its picks add, and the engine holds those same by-season
// values (`PlayerAsset.perWeek`, `PickAsset.adds`: the same numbers to the
// digit, scripts/model/three-years-check.ts). So each team's strength after
// is worked out the way Direction works it out, on the roster and picks it
// would hold, and laid over the table. Two things are held as they are:
//   - every pick's projected slot (the engine holds them too; a trade that
//     makes a team weaker really moves its own picks up a little)
//   - this season's title odds where they are the Simulator's: after is the
//     engine's title guide (./titleGuide.ts), the only read of it short of
//     running the Simulator
// The engine's change and the table's can differ: a player who lands on a
// bench adds points to the engine's lineup (he plays when a starter is out)
// and nothing to a best lineup. That is the lean written up in threeYears.ts,
// not a second answer: the change is the engine's, the standing is the
// table's.
// ============================================================

import { bestLineup, type PlayerHorizon } from "../direction/horizons";
import type { LeagueDirections } from "../direction/leagueDirection";
import { leagueThreeYears, type TeamThreeYears, type ThreeYearShift } from "../direction/threeYears";
import type { DirectionModel } from "../direction/teamDirection";
import type { EngineAsset, SideRead, TradeRead, ValueEngine } from "./engine";

export interface OfferSideYears {
  rosterId: number;
  /** The trade's change in lineup points a week in each season, as the engine reads it (what the cards show). */
  change: [number, number, number];
  /** The change in the table's strength (the best lineup and the picks' adds): what moves the rank and the title share. */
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
 * What a read side's trade does to its strength on the three-season table: the best lineup of the roster it would
 * hold less the one it holds, plus the adds of the picks it gets less those it gives. Null for a team the engine
 * doesn't hold.
 */
export function strengthChange(engine: ValueEngine, side: Pick<SideRead, "rosterId" | "gives" | "gets">): [number, number, number] | null {
  const team = engine.team(side.rosterId);
  if (!team) return null;
  const playerIds = (assets: readonly EngineAsset[]): string[] => assets.flatMap((a) => (a.kind === "player" ? [a.id] : []));
  const out = new Set(playerIds(side.gives));
  const after = [...team.players.filter((id) => !out.has(id)), ...playerIds(side.gets).filter((id) => !team.players.includes(id))];
  const horizons = new Map<string, PlayerHorizon>();
  for (const id of new Set([...team.players, ...after])) {
    const asset = engine.player(id);
    if (asset) horizons.set(id, { pos: asset.pos, w: asset.perWeek });
  }
  const adds = (assets: readonly EngineAsset[], k: 0 | 1 | 2): number => assets.reduce((s, a) => s + (a.kind === "pick" ? a.adds[k] : 0), 0);
  return ([0, 1, 2] as const).map((k) =>
    bestLineup(engine.slots, after, horizons, k).total - bestLineup(engine.slots, team.players, horizons, k).total
    + adds(side.gets, k) - adds(side.gives, k)) as [number, number, number];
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
  const before = leagueThreeYears(directions, { model });
  const after = leagueThreeYears(directions, {
    model, shift: new Map([[read.a.rosterId, shiftOf(read.a, moved.a)], [read.b.rosterId, shiftOf(read.b, moved.b)]]),
  });
  const side = (s: SideRead, strength: [number, number, number]): OfferSideYears => ({
    rosterId: s.rosterId, change: [...s.lineup.years] as [number, number, number], strength,
    before: before.teams.get(s.rosterId)!, after: after.teams.get(s.rosterId)!,
  });
  return { seasons: before.seasons, a: side(read.a, moved.a), b: side(read.b, moved.b) };
}
