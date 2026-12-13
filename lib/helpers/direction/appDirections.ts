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
import type { ModelPosition } from "../../projections/playerLayer";
import type { RookieModel } from "../../projections/rookieModel";
import { modelLineupSlots } from "../../projections/teamOutlook";
import { nextWinNowLines, replacementLevels } from "../../projections/winNow";
import modelValueJson from "../../projections/models/modelValue.json";
import rookiesJson from "../../projections/models/rookies.json";
import { VALUE_ENGINE_MODEL } from "../valueEngine/model";
import { leagueSlotCurve, type SlotCurvePoint } from "../valueEngine/slotCurve";
import { getStoredPickValue } from "../picks";
import { DEFAULT_SCORING } from "../scoring";
import { fillStandInLines, LAST_LINEUP_WEEK, marketHorizons, modelHorizons, type Horizons } from "./horizons";
import { buildLeagueDirections, DIRECTION_MODEL, type LeagueDirections } from "./leagueDirection";
import type { DirectionPick } from "./pickSlots";

export const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;
/** Market value from which a rostered player with no next-season line gets the stand-in's later seasons. */
export const STAND_IN_FLOOR = 500;
const ROOKIE_MODEL = rookiesJson as unknown as RookieModel;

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
 * runs and any Simulator Save, league_simulation_history). A league the user hasn't simulated lately still reads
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
  picks: readonly { season: string | number; round: number; roster_id: number | string; owner_id?: number | string; slot?: string | null; kicker?: { name: string } | null }[];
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

/** The league's scoring, with Sleeper's defaults under anything it leaves out. */
export const appScoring = (league: AppDirectionInput["league"]): Record<string, number> => league.scoring_settings ?? DEFAULT_SCORING;

/** The three-season player lines a league is read on: the model's saves, or the market stand-in when none can be read. */
export function appHorizons(input: Pick<AppDirectionInput, "league" | "rosters" | "players" | "outlook" | "week" | "season" | "dynastyValue" | "redraftValues">): Horizons {
  const inSeason = input.week >= 1 && input.week <= LAST_LINEUP_WEEK;
  const outlook = input.outlook;
  const horizons = outlook && outlook.next.length > 0
    ? modelHorizons({ ros: inSeason ? outlook.ros : [], next: outlook.next, nextSeason: (outlook.nextFiledSeason ?? input.season) + 1, scoring: appScoring(input.league), model: MODEL_VALUE })
    : null;
  const rostered = input.rosters.flatMap((r) => [...(r.players ?? [])]);
  const standIn = (playerIds: Iterable<string>, mode: "ros" | "next") => marketHorizons({
    playerIds, positionOf: (id) => input.players[id]?.position, ageOf: (id) => input.players[id]?.age,
    redraft: input.redraftValues, dynasty: input.dynastyValue, season: input.season, mode,
  });
  if (!horizons) return standIn(rostered, inSeason ? "ros" : "next");
  // The model has no next-season line for a player with no season to project from (most often one lost to injury):
  // no line is not no value. A rostered player the market still prices keeps the stand-in's later seasons, and
  // whatever the model has for the rest of this one.
  const missing = rostered.filter((id) => {
    const h = horizons.byId.get(id);
    const later = horizons.mode === "ros" ? (h?.w[1] ?? 0) + (h?.w[2] ?? 0) : (h?.w[0] ?? 0) + (h?.w[1] ?? 0) + (h?.w[2] ?? 0);
    return !(later > 0) && input.dynastyValue(id) >= STAND_IN_FLOOR;
  });
  if (missing.length > 0) {
    const filled = standIn(missing, horizons.mode);
    horizons.standIn = new Set<string>();
    for (const [id, s] of filled.byId) {
      const h = horizons.byId.get(id);
      // The model's position where it has one (the value engine seats him by it too).
      horizons.byId.set(id, { pos: h?.pos ?? s.pos, w: horizons.mode === "ros" ? [h?.w[0] ?? 0, s.w[1], s.w[2]] : s.w });
      horizons.standIn.add(id);
      // His later seasons as lines he always plays, so the bench reads them (horizons.ts teamStrength).
      fillStandInLines(horizons, id);
    }
  }
  return horizons;
}

// One curve per next-season save and league format (the Dashboard reads dozens of leagues, most on a few formats).
const curveCache = new WeakMap<readonly NextSeasonRow[], Map<string, SlotCurvePoint[]>>();

/**
 * What a rookie-draft pick adds in this league's own format (stage 21): its scoring, its lineup and its size, from
 * the model's next-season lines. Null without a next-season save: Direction's 12-team Superflex curve stands in.
 */
export function appSlotCurve(input: Pick<AppDirectionInput, "league" | "rosters" | "outlook">): SlotCurvePoint[] | null {
  const next = input.outlook?.next;
  const slots = modelLineupSlots(input.league.roster_positions ?? []);
  if (!next || next.length === 0 || slots.length === 0) return null;
  const scoring = appScoring(input.league);
  const key = `${input.rosters.length}|${slots.join(",")}|${JSON.stringify(scoring)}`;
  let byFormat = curveCache.get(next);
  if (!byFormat) { byFormat = new Map(); curveCache.set(next, byFormat); }
  const hit = byFormat.get(key);
  if (hit) return hit;
  const replacement = replacementLevels(nextWinNowLines(next, scoring), slots, input.rosters.length);
  const perWeek = Object.fromEntries(Object.entries(replacement).map(([pos, pts]) => [pos, pts / 17])) as Record<ModelPosition, number>;
  const curve = leagueSlotCurve({ model: VALUE_ENGINE_MODEL, rookies: ROOKIE_MODEL, scoring, replacementPerWeek: perWeek });
  byFormat.set(key, curve);
  return curve;
}

export const appPicks = (picks: AppDirectionInput["picks"]): DirectionPick[] =>
  picks.map((p) => ({ season: p.season, round: Number(p.round), roster_id: p.roster_id, owner_id: p.owner_id ?? p.roster_id, slot: p.slot ?? null, kicker: p.kicker?.name ?? null }));

/** Every team's direction in one league (null: the league has no lineup slots the model can fill, or no rosters). */
export function appLeagueDirections(input: AppDirectionInput): LeagueDirections | null {
  const slots = modelLineupSlots(input.league.roster_positions ?? []);
  if (slots.length === 0 || input.rosters.length < 2) return null;
  const horizons = appHorizons(input);
  const picks = appPicks(input.picks);
  const curve = horizons.source === "model" ? appSlotCurve(input) : null;
  return buildLeagueDirections({
    rosters: input.rosters, picks, slots, horizons,
    model: curve && curve.length > 0 ? { ...DIRECTION_MODEL, slotCurve: curve } : DIRECTION_MODEL,
    week: horizons.mode === "ros" ? input.week : 0,
    odds: input.sim?.odds ?? null, simSlots: input.sim?.simSlots ?? null, avgFinish: input.sim?.avgFinish ?? null,
    marketValue: input.dynastyValue,
    pickValue: (p) => getStoredPickValue(input.pickValues, { season: p.season, round: p.round, slot: p.slot ?? undefined }),
    nameOf: (id) => input.players[id]?.full_name ?? id,
    recentTrades: input.recentTrades ?? null,
  });
}
