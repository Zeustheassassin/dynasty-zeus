// ============================================================
// Direction from the app's own shapes (stage 20 of the 2026-11-30 Trade
// Finder rework plan). Pure: a Sleeper league, its rosters and picks, the
// model's saves, saved or live Simulator rows and the market's values in;
// buildLeagueDirections out. The selected league (useAppState), every league
// at once (hooks/useLeagueDirections.ts) and User Scout read through here.
// ============================================================

import type { CachedSimRow, LeagueSimulation, SimRow, SleeperPlayer } from "../../types";
import type { ModelValueModel } from "../../projections/modelValue";
import type { NextSeasonRow, RosRow } from "../../projections/outlook";
import { modelLineupSlots } from "../../projections/teamOutlook";
import modelValueJson from "../../projections/models/modelValue.json";
import { getStoredPickValue } from "../picks";
import { DEFAULT_SCORING } from "../scoring";
import { LAST_LINEUP_WEEK, marketHorizons, modelHorizons } from "./horizons";
import { buildLeagueDirections, type LeagueDirections } from "./leagueDirection";
import type { DirectionPick } from "./pickSlots";

const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;

/** The model's two saves as the app reads them (hooks/useOutlook.ts useModelOutlook). */
export interface DirectionOutlook {
  ros: readonly RosRow[];
  next: readonly NextSeasonRow[];
  /** The season the next-season save is filed under (the one it starts from). */
  nextFiledSeason: number | null;
}

export interface SimOdds {
  /** When the run was made (ms; absent on a live run: it is now). */
  at?: number;
  odds: Map<number, { playoff: number; title: number }>;
  /** Draft-slot odds by roster (a live run), or the average finish (a saved one). */
  simSlots?: Map<number, readonly number[]>;
  avgFinish?: Map<number, number>;
}

/** A live Simulator run's odds. */
export function oddsFromSimulation(sim: LeagueSimulation | null | undefined): SimOdds | null {
  if (!sim || sim.rows.length === 0) return null;
  const odds = new Map<number, { playoff: number; title: number }>();
  const simSlots = new Map<number, readonly number[]>();
  for (const row of sim.rows) {
    odds.set(Number(row.rosterId), { playoff: Number(row.playoffOdds) || 0, title: Number(row.titleOdds) || 0 });
    if (row.slotProbabilities?.length) simSlots.set(Number(row.rosterId), row.slotProbabilities);
  }
  return { odds, simSlots };
}

/**
 * A saved run's odds: the league_simulations rows (title odds, average finish), with the playoff odds of the run the
 * user last committed on this device where it has them (the two are written together, so they agree).
 */
export function oddsFromSaved(
  cached: Readonly<Record<number, CachedSimRow>> | null | undefined, committed?: Readonly<Record<number, SimRow>> | null
): SimOdds | null {
  const rows = Object.values(cached ?? {});
  if (rows.length === 0) return null;
  const odds = new Map<number, { playoff: number; title: number }>();
  const avgFinish = new Map<number, number>();
  let at = 0;
  for (const row of rows) {
    const id = Number(row.roster_id);
    odds.set(id, { playoff: Number(committed?.[id]?.playoffOdds ?? row.playoff_odds) || 0, title: Number(row.title_odds) || 0 });
    if (Number(row.avg_finish) > 0) avgFinish.set(id, Number(row.avg_finish));
    if (row.computed_at) at = Math.max(at, Date.parse(row.computed_at) || 0);
  }
  return { at, odds, avgFinish };
}

/**
 * The newest reading that covers every roster: the user's own saved run, or the shared weekly history (the cron's
 * run and anyone's Run All Sims, league_simulation_history). A league the user hasn't simulated lately still reads
 * its odds instead of dropping to lineup strength alone, and a months-old saved run doesn't outrank this week's.
 */
export function newestSim(rosterIds: readonly number[], ...candidates: (SimOdds | null | undefined)[]): SimOdds | null {
  let best: SimOdds | null = null;
  for (const c of candidates) {
    if (!c || !rosterIds.every((id) => c.odds.has(id))) continue;
    if (!best || (c.at ?? 0) > (best.at ?? 0)) best = c;
  }
  return best;
}

export interface AppDirectionInput {
  league: { roster_positions?: readonly string[] | null; scoring_settings?: Record<string, number> | null };
  rosters: readonly { roster_id: number | string; players?: readonly string[] | null }[];
  /** Every owned pick in the league. */
  picks: readonly { season: string | number; round: number; roster_id: number | string; owner_id?: number | string; slot?: string | null }[];
  players: Readonly<Record<string, Pick<SleeperPlayer, "position" | "age" | "full_name">>>;
  outlook: DirectionOutlook | null;
  /** The NFL week (0 outside the regular season) and season, as Sleeper reports them. */
  week: number;
  season: number;
  sim?: SimOdds | null;
  dynastyValue: (id: string) => number;
  redraftValues: Readonly<Record<string, number>>;
  pickValues: Record<string, number>;
  recentTrades?: ReadonlyMap<number, { picksIn: number; picksOut: number }> | null;
}

/** Every team's direction in one league (null: the league has no lineup slots the model can fill, or no rosters). */
export function appLeagueDirections(input: AppDirectionInput): LeagueDirections | null {
  const slots = modelLineupSlots(input.league.roster_positions ?? []);
  if (slots.length === 0 || input.rosters.length < 2) return null;
  const inSeason = input.week >= 1 && input.week <= LAST_LINEUP_WEEK;
  const scoring = input.league.scoring_settings ?? DEFAULT_SCORING;
  const outlook = input.outlook;
  let horizons = outlook && outlook.next.length > 0
    ? modelHorizons({ ros: inSeason ? outlook.ros : [], next: outlook.next, nextSeason: (outlook.nextFiledSeason ?? input.season) + 1, scoring, model: MODEL_VALUE })
    : null;
  if (!horizons) {
    horizons = marketHorizons({
      playerIds: input.rosters.flatMap((r) => [...(r.players ?? [])]),
      positionOf: (id) => input.players[id]?.position, ageOf: (id) => input.players[id]?.age,
      redraft: input.redraftValues, dynasty: input.dynastyValue, season: input.season, mode: inSeason ? "ros" : "next",
    });
  }
  const picks: DirectionPick[] = input.picks.map((p) => ({ season: p.season, round: Number(p.round), roster_id: p.roster_id, owner_id: p.owner_id ?? p.roster_id, slot: p.slot ?? null }));
  return buildLeagueDirections({
    rosters: input.rosters, picks, slots, horizons,
    week: horizons.mode === "ros" ? input.week : 0,
    odds: input.sim?.odds ?? null, simSlots: input.sim?.simSlots ?? null, avgFinish: input.sim?.avgFinish ?? null,
    marketValue: input.dynastyValue,
    pickValue: (p) => getStoredPickValue(input.pickValues, { season: p.season, round: p.round, slot: p.slot ?? undefined }),
    nameOf: (id) => input.players[id]?.full_name ?? id,
    recentTrades: input.recentTrades ?? null,
  });
}
