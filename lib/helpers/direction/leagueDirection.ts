// ============================================================
// One league's Direction, assembled (stage 20 of the 2026-11-30 Trade Finder
// rework plan). Pure: rosters, picks, the three-season player lines
// (./horizons.ts), the Simulator's odds and the market's values in; every
// team's read (./teamDirection.ts) and every future pick's projected slot
// (./pickSlots.ts) out. The app (useAppState, useLeagueDirections), User
// Scout and the offline check (scripts/model/direction-measure.ts) all call
// this one function.
// ============================================================

import directionModelJson from "./models/direction.json";
import { bestLineup, oldCoreShare, teamStrength, type Horizons, type TeamLineup } from "./horizons";
import {
  pickAdds, readOf, slotKey, slotsFromFinish, slotsFromSim, slotsFromStrength, type DirectionPick, type SlotRead,
} from "./pickSlots";
import { tankTells } from "./tankRead";
import { classifyLeague, type DirectionModel, type DirectionTeamInput, type TeamDirection } from "./teamDirection";

export const DIRECTION_MODEL = directionModelJson as unknown as DirectionModel;

export interface DirectionRoster {
  roster_id: number | string;
  players?: readonly string[] | null;
}

export interface LeagueDirectionInput {
  rosters: readonly DirectionRoster[];
  /** Every pick owned in the league. */
  picks: readonly DirectionPick[];
  /** The league's starting slots the model can fill (teamOutlook.ts modelLineupSlots). */
  slots: readonly string[];
  horizons: Horizons;
  /** The NFL week (0 = no regular season under way). */
  week: number;
  /** The Simulator's odds by roster, percent. Used only when every team has them. */
  odds?: ReadonlyMap<number, { playoff: number; title: number }> | null;
  /** The Simulator's draft-slot odds by roster (index = slot), or failing that its average finish. */
  simSlots?: ReadonlyMap<number, readonly number[]> | null;
  avgFinish?: ReadonlyMap<number, number> | null;
  /** Market value of a player, and of a pick. */
  marketValue: (id: string) => number;
  pickValue: (pick: DirectionPick) => number;
  nameOf: (id: string) => string;
  /** Picks taken and given in each team's recent trades (the selected league only). */
  recentTrades?: ReadonlyMap<number, { picksIn: number; picksOut: number }> | null;
  model?: DirectionModel;
}

export interface LeagueDirections {
  teams: Map<number, TeamDirection>;
  /** Every future pick's projected slot, by class and the roster it came from (pickSlots.ts slotKey). */
  pickSlots: Map<string, SlotRead>;
  /** The season in play. */
  season: number;
  mode: "ros" | "next";
  /** Where the player lines came from ("market" = the stand-in: no model save could be read). */
  source: "model" | "market";
}

/** The title-share scale for each of the three seasons: the season in play on the Simulator's own, later ones by how
 *  far out they are (one season further once the coming season is the first of the three). */
export const directionBetas = (model: DirectionModel, mode: "ros" | "next"): [number, number, number] =>
  mode === "ros" ? [model.beta.now, model.beta.next[0], model.beta.next[1]] : [model.beta.now, model.beta.next[1], model.beta.next[2]];

export function buildLeagueDirections(input: LeagueDirectionInput): LeagueDirections {
  const model = input.model ?? DIRECTION_MODEL;
  const { horizons, slots } = input;
  const season = horizons.season;
  const rosters = input.rosters.map((r) => ({ id: Number(r.roster_id), players: [...(r.players ?? [])] }));
  const n = rosters.length;
  const ids = rosters.map((r) => r.id);
  // Who starts when everyone plays (the old core, the tank tells), and the team's strength: its lineup with every
  // player's chance to play counted, the bench filling in (horizons.ts teamStrength; the user, 2026-12-13: "direction
  // should always count the bench").
  const lineups = new Map<number, [TeamLineup, TeamLineup, TeamLineup]>(rosters.map((r) => [r.id, [
    bestLineup(slots, r.players, horizons.byId, 0), bestLineup(slots, r.players, horizons.byId, 1), bestLineup(slots, r.players, horizons.byId, 2),
  ]]));
  const fromPlayers = new Map<number, [number, number, number]>(rosters.map((r) => [r.id, [
    teamStrength(slots, r.players, horizons, 0), teamStrength(slots, r.players, horizons, 1), teamStrength(slots, r.players, horizons, 2),
  ]]));
  const owned = new Map<number, DirectionPick[]>(ids.map((id) => [id, []]));
  for (const p of input.picks) owned.get(Number(p.owner_id))?.push(p);

  // Slots, a class at a time: each class is drafted in the reverse order of the season before it, and a season's
  // strength counts the picks already placed.
  const pickSlots = new Map<string, SlotRead>();
  const adds = new Map<number, [number, number, number]>(ids.map((id) => [id, [0, 0, 0]]));
  const place = (classSeason: number, reads: ReadonlyMap<number, SlotRead>) => {
    for (const [id, read] of reads) pickSlots.set(slotKey(classSeason, id), read);
  };
  const addClass = (classSeason: number) => {
    for (const id of ids) {
      const total = adds.get(id)!;
      for (const p of owned.get(id)!) {
        if (Number(p.season) !== classSeason) continue;
        const a = pickAdds(p, readOf(p, pickSlots), n, season, model.slotCurve);
        total[0] += a[0]; total[1] += a[1]; total[2] += a[2];
      }
    }
  };
  const tau = horizons.mode === "ros" ? [model.tau.ros, model.tau.next[0], model.tau.next[1]] : model.tau.next;
  const betas = directionBetas(model, horizons.mode);
  const strengthIn = (year: 0 | 1 | 2) => new Map(ids.map((id) => [id, fromPlayers.get(id)![year] + adds.get(id)![year]]));

  addClass(season); // a class not drafted yet whose order is set
  const sim = input.simSlots && ids.every((id) => input.simSlots!.has(id)) ? slotsFromSim(input.simSlots, n) : null;
  const finish = input.avgFinish && ids.every((id) => input.avgFinish!.has(id)) ? slotsFromFinish(input.avgFinish) : null;
  place(season + 1, sim && sim.size === n ? sim : finish ?? slotsFromStrength(strengthIn(0), tau[0], season));
  addClass(season + 1);
  place(season + 2, slotsFromStrength(strengthIn(1), tau[1], season + 1));
  addClass(season + 2);
  place(season + 3, slotsFromStrength(strengthIn(2), tau[2], season + 2));

  const tells = tankTells(
    rosters.map((r) => ({ rosterId: r.id, playerIds: r.players, lineup: lineups.get(r.id)![0], recentTrades: input.recentTrades?.get(r.id) ?? null })),
    slots, horizons.byId, horizons.mode === "ros",
  );

  const hasOdds = !!input.odds && ids.every((id) => input.odds!.has(id));
  const teams: DirectionTeamInput[] = rosters.map((r) => {
    const [l1] = lineups.get(r.id)!;
    const old = oldCoreShare(l1, horizons.byId, horizons.mode);
    const marketValue = r.players.reduce((s, id) => s + (input.marketValue(id) || 0), 0)
      + owned.get(r.id)!.reduce((s, p) => s + (input.pickValue(p) || 0), 0);
    return {
      rosterId: r.id,
      players: fromPlayers.get(r.id)!,
      picks: adds.get(r.id)!,
      odds: hasOdds ? input.odds!.get(r.id)! : null,
      oldShare: old.share,
      fading: old.fading.map(input.nameOf),
      marketValue,
      tells: tells.get(r.id) ?? [],
    };
  });
  return {
    teams: classifyLeague({ season, week: input.week, teams, betas }),
    pickSlots, season, mode: horizons.mode, source: horizons.source,
  };
}
