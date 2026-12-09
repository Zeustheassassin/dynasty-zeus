// ============================================================
// The value engine from the app's own shapes (stage 21 of the 2026-11-30
// Trade Finder rework plan). Pure: what Direction was built from, plus the
// league's Direction itself, in; buildValueEngine out. The selected league
// (hooks/useValueEngine.ts) and the offline check
// (scripts/model/value-engine-measure.ts) read through here.
// ============================================================

import { modelLineupSlots } from "../../projections/teamOutlook";
import { appHorizons, appPicks, appScoring, appSlotCurve, MODEL_VALUE, type AppDirectionInput } from "../direction/appDirections";
import { DIRECTION_MODEL, type LeagueDirections } from "../direction/leagueDirection";
import type { DirectionPick } from "../direction/pickSlots";
import { getStoredPickValue } from "../picks";
import { buildValueEngine, type ValueEngine } from "./engine";
import type { SlotCurvePoint } from "./slotCurve";

const pad = (place: number) => String(place).padStart(2, "0");
/** What a round's early / mid / late third is worth next to the round's average when the market prices only the round
 *  (the pick cards' own multipliers). */
const BAND_FACTOR = { early: 1.2, mid: 1, late: 0.8 } as const;

/**
 * The market's price for a pick at a place in its round: the published slot price, else the published Early / Mid /
 * Late price for the place's third of this league, else the round's price moved by the third. `place` null = the
 * round's own price (or the pick's set slot).
 */
export function pickMarketAt(
  values: Record<string, number>, pick: Pick<DirectionPick, "season" | "round" | "slot">, place: number | null, teams: number
): number {
  if (place == null) return getStoredPickValue(values, { season: pick.season, round: pick.round, slot: pick.slot ?? undefined });
  const season = String(pick.season), round = Number(pick.round);
  const at = Math.min(Math.max(1, Math.round(place)), Math.max(1, teams));
  const exact = values[`${season}-${round}.${pad(at)}`];
  if (exact) return exact;
  const band = at <= Math.ceil(teams / 3) ? "early" : at <= Math.ceil((teams * 2) / 3) ? "mid" : "late";
  const published = values[`${season}-${round}-${band}`];
  if (published) return published;
  return Math.round((values[`${season}-${round}`] || 0) * BAND_FACTOR[band]);
}

export interface AppEngineInput extends AppDirectionInput {
  /** The league's rosters, as Direction reads them. Sleeper's own rows also carry Max PF to date (`settings.ppts`):
   *  the engine reads the race for the first pick from it (engine.ts TankRace). */
  rosters: readonly { roster_id: number | string; players?: readonly string[] | null; settings?: { ppts?: number | null; ppts_decimal?: number | null } | null }[];
  /** The league's Direction, built from the same inputs (appLeagueDirections). */
  directions: LeagueDirections;
  /** The market's 30-day change by player (FantasyCalc's trend). */
  trend30?: Readonly<Record<string, number>> | null;
  /** The first fantasy-playoff week (Sleeper's `playoff_week_start`); absent = week 15. */
  playoffWeekStart?: number | null;
  /** Overall NFL draft pick by Sleeper id, for the players the caller knows it for (nfl_player_ids.draft_number):
   *  what makes a young player a cornerstone to the trade generator (lib/helpers/generator/tradeGain.ts). */
  draftPicks?: Readonly<Record<string, number>> | null;
}

/** The league's own pick curve, or Direction's 12-team Superflex one when no next-season save can be read. */
export const appEngineCurve = (input: Pick<AppDirectionInput, "league" | "rosters" | "outlook">): SlotCurvePoint[] =>
  appSlotCurve(input) ?? DIRECTION_MODEL.slotCurve.map((c) => ({ par: c.par, hit: 0 }));

export function appValueEngine(input: AppEngineInput): ValueEngine | null {
  const slots = modelLineupSlots(input.league.roster_positions ?? []);
  if (slots.length === 0 || input.rosters.length < 2) return null;
  const horizons = appHorizons(input);
  // Direction and the engine must be read on the same lines: a Direction built before the model's saves arrived
  // doesn't belong to an engine built after.
  if (horizons.source !== input.directions.source || horizons.mode !== input.directions.mode) return null;
  const teams = input.rosters.length;
  const start = Number(input.playoffWeekStart);
  const playoffWeeks = Number.isInteger(start) && start >= 12 && start <= 17 ? [start, start + 1, start + 2].filter((w) => w <= 17) : undefined;
  const usingModel = horizons.source === "model" && !!input.outlook;
  return buildValueEngine({
    slots, scoring: appScoring(input.league), rosters: input.rosters, picks: appPicks(input.picks),
    directions: input.directions, horizons,
    outlook: usingModel ? { ros: horizons.mode === "ros" ? input.outlook!.ros : [], next: input.outlook!.next } : null,
    market: {
      player: input.dynastyValue,
      redraft: (id) => input.redraftValues[id] ?? 0,
      pickAt: (pick, place) => pickMarketAt(input.pickValues, pick, place, teams),
    },
    info: (id) => { const p = input.players[id]; return p ? { name: p.full_name, position: p.position, age: p.age, yearsExp: (p as { years_exp?: number | null }).years_exp ?? null, draftPick: input.draftPicks?.[id] ?? null } : undefined; },
    curve: appEngineCurve(input),
    trend30: input.trend30 ? (id) => input.trend30![id] : undefined,
    playoffWeeks,
    week: input.week,
    modelValue: MODEL_VALUE,
  });
}
